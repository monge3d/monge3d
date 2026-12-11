// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The thumbnail handler of `.mprt` files for the Windows file explorer: an in-process COM server
// implementing `IThumbnailProvider` and `IInitializeWithStream`, registered by
// `packaging/windows/installer.nsi`. It reads the head of the stream, takes the PNG the file
// carries (`thumbnail_head.hpp`) and decodes it with WIC, which is part of Windows.
//
// The shell interfaces are declared here with their documented IIDs and method order rather than
// taken from `thumbcache.h` and `propsys.h`, and every GUID is a constant of this file: the DLL
// then needs no import library beyond `ole32` and `gdi32`, whatever the mingw-w64 headers ship.
#define NOMINMAX
#include <windows.h>
#include <objidl.h>
#include <wincodec.h>

#include <algorithm>
#include <atomic>
#include <cstring>
#include <new>
#include <string>

#include "thumbnail_head.hpp"

namespace {

// Also written by the installer, which names the handler under `.mprt\ShellEx`.
constexpr GUID kClsidProvider = {0x9f073e21, 0x02c7, 0x47ec, {0xae, 0xad, 0xff, 0xcd, 0x3c, 0x5f, 0x60, 0xd4}};
constexpr GUID kIidUnknown = {0x00000000, 0x0000, 0x0000, {0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}};
constexpr GUID kIidClassFactory = {0x00000001, 0x0000, 0x0000, {0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}};
constexpr GUID kIidThumbnailProvider = {0xe357fccd, 0xa995, 0x4576, {0xb0, 0x1f, 0x23, 0x46, 0x30, 0x15, 0x4e, 0x96}};
constexpr GUID kIidInitializeWithStream = {0xb824b49d, 0x22ac, 0x4161, {0xac, 0x8a, 0x99, 0x16, 0xe8, 0xfa, 0x3f, 0x7f}};
constexpr GUID kClsidWicFactory = {0xcacaf262, 0x9370, 0x4615, {0xa1, 0x3b, 0x9f, 0x55, 0x39, 0xda, 0x4c, 0x0a}};
constexpr GUID kIidWicFactory = {0xec5ec8a9, 0xc395, 0x4314, {0x9c, 0x77, 0x54, 0xd7, 0xa9, 0x35, 0xff, 0x70}};
constexpr GUID kPixelFormatBgra = {0x6fddc324, 0x4e03, 0x4bfe, {0xb1, 0x85, 0x3d, 0x77, 0x76, 0x8d, 0xc9, 0x0f}};

// `WTSAT_ARGB` of `WTS_ALPHATYPE`: the bitmap carries straight alpha.
constexpr DWORD kAlphaArgb = 2;

bool same(const GUID& a, const GUID& b) { return std::memcmp(&a, &b, sizeof(GUID)) == 0; }

struct InitializeWithStream : IUnknown {
  virtual HRESULT STDMETHODCALLTYPE Initialize(IStream* stream, DWORD mode) = 0;
};

struct ThumbnailProvider : IUnknown {
  virtual HRESULT STDMETHODCALLTYPE GetThumbnail(UINT size, HBITMAP* bitmap, DWORD* alpha) = 0;
};

std::atomic<long> liveObjects{0};
std::atomic<long> serverLocks{0};

template <typename T>
struct Released {
  T* p = nullptr;
  ~Released() {
    if (p) p->Release();
  }
};

// Read in pieces, so that a file without a picture costs one piece, not the whole head.
std::string readHead(IStream* stream) {
  std::string head;
  constexpr ULONG kPiece = 64 * 1024;
  while (head.size() < monge3d::thumbnail::kHeadBytes) {
    const std::size_t old = head.size();
    head.resize(old + kPiece);
    ULONG read = 0;
    const HRESULT hr = stream->Read(head.data() + old, kPiece, &read);
    head.resize(old + read);
    if (FAILED(hr) || read == 0 || !monge3d::thumbnail::mayHold(head)) break;
  }
  return head;
}

HRESULT bitmapOfPng(const std::vector<std::uint8_t>& png, UINT size, HBITMAP* out) {
  Released<IWICImagingFactory> wic;
  HRESULT hr = CoCreateInstance(kClsidWicFactory, nullptr, CLSCTX_INPROC_SERVER, kIidWicFactory, reinterpret_cast<void**>(&wic.p));
  if (FAILED(hr)) return hr;
  Released<IWICStream> stream;
  if (FAILED(hr = wic.p->CreateStream(&stream.p))) return hr;
  if (FAILED(hr = stream.p->InitializeFromMemory(const_cast<BYTE*>(png.data()), static_cast<DWORD>(png.size())))) return hr;
  Released<IWICBitmapDecoder> decoder;
  if (FAILED(hr = wic.p->CreateDecoderFromStream(stream.p, nullptr, WICDecodeMetadataCacheOnDemand, &decoder.p))) return hr;
  Released<IWICBitmapFrameDecode> frame;
  if (FAILED(hr = decoder.p->GetFrame(0, &frame.p))) return hr;
  UINT width = 0, height = 0;
  if (FAILED(hr = frame.p->GetSize(&width, &height))) return hr;
  if (width == 0 || height == 0) return E_FAIL;

  IWICBitmapSource* source = frame.p;
  Released<IWICBitmapScaler> scaler;
  if (size > 0 && (width > size || height > size)) {
    const UINT w = width >= height ? size : std::max<UINT>(1, width * size / height);
    const UINT h = height >= width ? size : std::max<UINT>(1, height * size / width);
    if (FAILED(hr = wic.p->CreateBitmapScaler(&scaler.p))) return hr;
    if (FAILED(hr = scaler.p->Initialize(frame.p, w, h, WICBitmapInterpolationModeFant))) return hr;
    source = scaler.p;
    width = w;
    height = h;
  }
  Released<IWICFormatConverter> converter;
  if (FAILED(hr = wic.p->CreateFormatConverter(&converter.p))) return hr;
  if (FAILED(hr = converter.p->Initialize(source, kPixelFormatBgra, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) return hr;

  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = static_cast<LONG>(width);
  info.bmiHeader.biHeight = -static_cast<LONG>(height);  // top-down, as WIC copies rows
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP bitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!bitmap) return E_OUTOFMEMORY;
  const UINT stride = width * 4;
  hr = converter.p->CopyPixels(nullptr, stride, stride * height, static_cast<BYTE*>(bits));
  if (FAILED(hr)) {
    DeleteObject(bitmap);
    return hr;
  }
  *out = bitmap;
  return S_OK;
}

class Provider final : public InitializeWithStream, public ThumbnailProvider {
 public:
  Provider() { ++liveObjects; }

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** out) override {
    if (!out) return E_POINTER;
    if (same(iid, kIidUnknown) || same(iid, kIidInitializeWithStream)) {
      *out = static_cast<InitializeWithStream*>(this);
    } else if (same(iid, kIidThumbnailProvider)) {
      *out = static_cast<ThumbnailProvider*>(this);
    } else {
      *out = nullptr;
      return E_NOINTERFACE;
    }
    AddRef();
    return S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
  ULONG STDMETHODCALLTYPE Release() override {
    const ULONG left = --refs_;
    if (left == 0) delete this;
    return left;
  }

  HRESULT STDMETHODCALLTYPE Initialize(IStream* stream, DWORD) override {
    if (!stream) return E_INVALIDARG;
    if (stream_) return HRESULT_FROM_WIN32(ERROR_ALREADY_INITIALIZED);
    stream->AddRef();
    stream_ = stream;
    return S_OK;
  }

  // No picture in the file: a failure, and the explorer shows the icon of the file type.
  HRESULT STDMETHODCALLTYPE GetThumbnail(UINT size, HBITMAP* bitmap, DWORD* alpha) override {
    if (!bitmap) return E_POINTER;
    *bitmap = nullptr;
    if (!stream_) return E_UNEXPECTED;
    try {
      const auto png = monge3d::thumbnail::pngOfHead(readHead(stream_));
      if (!png) return E_FAIL;
      const HRESULT hr = bitmapOfPng(*png, size, bitmap);
      if (SUCCEEDED(hr) && alpha) *alpha = kAlphaArgb;
      return hr;
    } catch (const std::bad_alloc&) {
      return E_OUTOFMEMORY;
    } catch (...) {
      return E_FAIL;
    }
  }

 private:
  ~Provider() {
    if (stream_) stream_->Release();
    --liveObjects;
  }

  std::atomic<ULONG> refs_{1};
  IStream* stream_ = nullptr;
};

class Factory final : public IClassFactory {
 public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** out) override {
    if (!out) return E_POINTER;
    if (same(iid, kIidUnknown) || same(iid, kIidClassFactory)) {
      *out = static_cast<IClassFactory*>(this);
      return S_OK;
    }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  // The factory is a static object: counting its references would only matter for its lifetime.
  ULONG STDMETHODCALLTYPE AddRef() override { return 2; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }

  HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* outer, REFIID iid, void** out) override {
    if (!out) return E_POINTER;
    *out = nullptr;
    if (outer) return CLASS_E_NOAGGREGATION;
    Provider* provider = new (std::nothrow) Provider();
    if (!provider) return E_OUTOFMEMORY;
    const HRESULT hr = provider->QueryInterface(iid, out);
    provider->Release();
    return hr;
  }
  HRESULT STDMETHODCALLTYPE LockServer(BOOL lock) override {
    if (lock)
      ++serverLocks;
    else
      --serverLocks;
    return S_OK;
  }
};

Factory factory;

}  // namespace

extern "C" HRESULT STDAPICALLTYPE DllGetClassObject(REFCLSID clsid, REFIID iid, void** out) {
  if (!out) return E_POINTER;
  *out = nullptr;
  if (!same(clsid, kClsidProvider)) return CLASS_E_CLASSNOTAVAILABLE;
  return factory.QueryInterface(iid, out);
}

extern "C" HRESULT STDAPICALLTYPE DllCanUnloadNow() { return liveObjects == 0 && serverLocks == 0 ? S_OK : S_FALSE; }

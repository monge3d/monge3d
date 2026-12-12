// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useRef } from "react";

import * as files from "../app/partFiles";
import * as saving from "../app/saveParts";
import { desktop } from "../desktop";
import { Block, BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_TEXT, Dialog, Field, FieldError, INPUT } from "./Dialog";
import { t } from "../i18n/i18n";

const LIST = "max-h-48 overflow-y-auto rounded-[var(--radius-group)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px]";

/** Part Not Found and Work Folders: see "Files of a work folder" in protocol/README.md. */
export function PartFileDialogs() {
  const state = files.usePartFiles();
  const save = saving.useSaveParts();
  return (
    <>
      {save.open && <SaveParts />}
      {save.member && <MemberSaveAs />}
      {state.missingOpen && state.missing.length > 0 && <PartNotFound />}
      {state.foldersOpen && desktop && <WorkFolders />}
    </>
  );
}

function PartNotFound() {
  const { missing } = files.usePartFiles();
  const chooser = useRef<HTMLInputElement>(null);
  const footer = (
    <div className="flex justify-end gap-1.5">
      <button type="button" className={BUTTON_TEXT} onClick={() => (desktop ? void files.findMissingFile() : chooser.current?.click())}>
        {t("Find File…")}
      </button>
      {desktop && (
        <button type="button" className={BUTTON_TEXT} onClick={() => void files.findMissingInFolder()}>
          {t("Add Search Folder…")}
        </button>
      )}
      <button type="button" className={BUTTON_TEXT} onClick={files.closeMissing}>
        {t("Close")}
      </button>
    </div>
  );
  return (
    <Dialog title="Part Not Found" onClose={files.closeMissing} width={380} modal footer={footer}>
      <Block title={missing.length === 1 ? "This part could not be found" : `These ${missing.length} parts could not be found`}>
        <ul aria-label="Missing parts" className={LIST}>
          {missing.map((each) => (
            <li key={each.part} className="py-0.5">
              <span className="font-semibold">{each.name || each.part}</span>
              <span className="text-[var(--muted)]"> {each.file ? `last at ${each.file}` : t("never saved to a file")}</span>
            </li>
          ))}
        </ul>
      </Block>
      <input
        ref={chooser}
        type="file"
        accept=".mprt,application/json"
        aria-label="Missing part file"
        className="hidden"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          if (chosen) void files.findMissingFile(chosen);
          event.target.value = "";
        }}
      />
    </Dialog>
  );
}

function WorkFolders() {
  const { folders } = files.usePartFiles();
  return (
    <Dialog title="Work Folders" onClose={files.closeFolders} width={420} footer={<div className="flex justify-end"><button type="button" className={BUTTON_TEXT} onClick={files.closeFolders}>{t("Close")}</button></div>}>
      <Block title="Work Folder">
        <div className="flex items-center gap-2">
          <span aria-label="Work folder" className="min-w-0 flex-1 truncate">{folders.work ?? t("None: Save asks for one")}</span>
          <button type="button" className={BUTTON_TEXT} onClick={files.chooseWorkFolder}>
            {t("Choose…")}
          </button>
        </div>
      </Block>
      {files.libraryFolderAvailable && folders.library !== undefined && (
        <Block title="Standard Parts Folder">
          <div className="flex items-center gap-2">
            <span aria-label="Standard parts folder" className="min-w-0 flex-1 truncate">{folders.library}</span>
            <button type="button" className={BUTTON_TEXT} onClick={files.chooseLibraryFolder}>
              {t("Choose…")}
            </button>
          </div>
        </Block>
      )}
      <Block title="Search Folders">
        <ul aria-label="Search folders" className={LIST}>
          {folders.search.length === 0 && <li className="text-[var(--muted)]">{t("None")}</li>}
          {folders.search.map((folder) => (
            <li key={folder} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{folder}</span>
              {files.subfoldersAvailable && (
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={folders.subfolders?.includes(folder) ?? false} onChange={(event) => files.setSearchSubfolders(folder, event.target.checked)} />
                  {t("Subfolders")}
                </label>
              )}
              <button type="button" className={BUTTON_TEXT} onClick={() => files.removeSearchFolder(folder)}>
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex justify-between pt-1">
          <span />
          <button type="button" className={BUTTON_TEXT} onClick={() => void files.addSearchFolder()}>
            {t("Add…")}
          </button>
        </div>
      </Block>
    </Dialog>
  );
}

const STATE_LABEL = { new: "New", modified: "Modified" } as const;

/**
 * Save Parts, and the question at Close: each file with changes, checked at first, with its path and
 * what it is; Save, or Save and Close, writes the checked ones only.
 */
function SaveParts() {
  const { rows, checked, closing } = saving.useSaveParts();
  const count = rows.filter((each) => checked.has(each.doc)).length;
  return (
    <>
      <div data-testid="modal-backdrop" className="fixed inset-0 z-[60] bg-black/25" />
      <div
        role={closing ? "alertdialog" : "dialog"}
        aria-label={closing?.title ?? "Save Parts"}
        aria-modal
        onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), saving.cancelSaveParts())}
        className="fixed left-1/2 top-20 z-[61] w-[32rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-dialog)] border border-[var(--dialog-border)] bg-[var(--dialog)] text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)] [font-family:var(--font-ui)]"
      >
        <p className="px-3.5 pt-3 text-[15px] font-semibold">{closing?.title ?? t("Save Parts")}</p>
        <ul aria-label="Files with changes" className={`mx-3 mt-2 ${LIST}`}>
          {rows.map((row) => (
            <li key={row.doc} className="flex items-center gap-2 py-0.5">
              <input type="checkbox" aria-label={row.name} checked={checked.has(row.doc)} onChange={() => saving.toggleRow(row.doc)} className="accent-[var(--copper)]" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-semibold">{row.name}</span>
                <span className="text-[var(--muted)]"> {row.file}</span>
              </span>
              <span data-state={row.state} className="shrink-0 text-[var(--muted)]">{STATE_LABEL[row.state]}</span>
            </li>
          ))}
        </ul>
        <div className="flex gap-1.5 px-3 pt-1.5">
          <button type="button" className={BUTTON_TEXT} disabled={count === rows.length} onClick={() => saving.checkAll(true)}>
            {t("Select All")}
          </button>
          <button type="button" className={BUTTON_TEXT} disabled={count === 0} onClick={() => saving.checkAll(false)}>
            {t("Select None")}
          </button>
        </div>
        <div className="mt-2 flex justify-end gap-1.5 border-t border-[var(--hairline)] bg-[var(--dialog-footer)] px-3 py-2.5">
          <button type="button" className={BUTTON_TEXT} onClick={saving.cancelSaveParts}>
            {t("Cancel")}
          </button>
          {closing?.discard && (
            <button type="button" className={BUTTON_SECONDARY} onClick={saving.closeWithoutSaving}>
              {closing.exit ? t("Exit Without Saving") : t("Close Without Saving")}
            </button>
          )}
          <button type="button" autoFocus className={BUTTON_PRIMARY} disabled={closing ? rows.length === 0 : count === 0} onClick={saving.saveChecked}>
            {closing?.exit ? t("Save and Exit") : closing ? t("Save and Close") : t("Save")}
          </button>
        </div>
      </div>
    </>
  );
}

/** Save As of a member of a family changed in the session: its file is only ever written from its row. */
function MemberSaveAs() {
  const { member } = saving.useSaveParts();
  const errorId = useId();
  if (!member) return null;
  const footer = (
    <div className="flex justify-end gap-1.5">
      <button type="button" className={BUTTON_TEXT} onClick={saving.cancelMemberSaveAs}>
        {t("Cancel")}
      </button>
      <button type="button" className={BUTTON_PRIMARY} onClick={saving.memberSaveAs}>
        {t("Save As")}
      </button>
    </div>
  );
  return (
    <Dialog title="Save Member As" onClose={saving.cancelMemberSaveAs} onSubmit={saving.memberSaveAs} width={360} modal footer={footer}>
      <p className="px-1.5 pb-1.5">
        {t("Saving")} <span className="font-semibold">{member.name}</span> {t("under another name breaks its link with the family table.")}
      </p>
      <Field label="Part Name">
        <input
          aria-label="Part Name"
          autoFocus
          value={member.typed}
          aria-invalid={member.error ? true : undefined}
          aria-describedby={member.error ? errorId : undefined}
          onChange={(event) => saving.setMemberName(event.target.value)}
          className={`${INPUT} w-48`}
        />
      </Field>
      {member.error && <FieldError id={errorId} text={member.error} />}
    </Dialog>
  );
}

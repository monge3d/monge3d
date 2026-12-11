// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from "react";

import * as app from "../app/controller";
import { ABOUT_AUTHOR, ABOUT_COPYRIGHT, ABOUT_LICENCE, ABOUT_LINKS, ABOUT_WARRANTY } from "../app/about";
import { useApp } from "../app/store";
import { build, buildLabel, version } from "../build";
import { CloseButton, Dialog } from "./Dialog";
import { t } from "../i18n/i18n";

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-2 py-0.5 text-[13px]">
    <span className="w-24 shrink-0 text-[var(--muted)]">{label}</span>
    <span className="min-w-0 break-words">{children}</span>
  </div>
);

/** Help > About Monge3D. A link opens in a new tab, which the desktop shell hands to the system browser. */
export function AboutDialog() {
  const open = useApp("aboutOpen");
  if (!open) return null;
  const footer = <CloseButton onClose={app.closeAbout} />;
  return (
    <Dialog title="About Monge3D" icon="information" onClose={app.closeAbout} width={360} modal footer={footer}>
      <div className="flex flex-col rounded-[var(--radius-group)] bg-[var(--surface)] px-1.5 py-1.5">
      <div className="pb-1 text-[15px] font-semibold">{t("Monge3D")}</div>
      <Row label={t("Version")}>{build ? `${version} · ${buildLabel(build)}` : version}</Row>
      <Row label={t("Author")}>{ABOUT_AUTHOR}</Row>
      <Row label={t("Licence")}>{ABOUT_LICENCE}</Row>
      <div className="py-0.5 text-[13px]">{t(ABOUT_WARRANTY)}</div>
      {ABOUT_LINKS.map((link) => (
        <Row key={link.url} label={t(link.label)}>
          <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] underline">
            {link.url.replace("https://", "")}
          </a>
        </Row>
      ))}
      <div className="pt-1 text-[12px] text-[var(--muted)]">{ABOUT_COPYRIGHT}</div>
      </div>
    </Dialog>
  );
}

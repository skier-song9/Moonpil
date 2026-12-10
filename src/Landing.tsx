import { useState } from "react";
import { lang, switchLang, t } from "./i18n";

export default function Landing() {
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);

  async function createBoard() {
    setCreating(true);
    setFailed(false);
    try {
      const response = await fetch("/api/boards", { method: "POST" });
      if (!response.ok) throw new Error(String(response.status));
      const { code } = (await response.json()) as { code: string };
      location.assign(`/b/${code}`);
    } catch {
      setCreating(false);
      setFailed(true);
    }
  }

  return (
    <main className="landing">
      <img className="logo" src="/logo.png" alt="" width={160} height={160} />
      <h1>Pilgi</h1>
      <p className="tagline">{t("tagline")}</p>
      <button className="button primary" onClick={createBoard} disabled={creating}>
        {creating ? t("creating") : t("newBoard")}
      </button>
      {failed && <p className="error">{t("createFailed")}</p>}
      <button className="lang-switch" onClick={() => switchLang(lang === "ko" ? "en" : "ko")}>
        {lang === "ko" ? "English" : "한국어"}
      </button>
    </main>
  );
}

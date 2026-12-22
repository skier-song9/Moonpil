import { useState } from "react";
import { lang, switchLang, t } from "./i18n";
import { CopyLine, QuotaNext } from "./panels";
import { isQuotaResponse } from "./quota";

export default function Landing() {
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState<"error" | "quota" | null>(null);

  async function createBoard() {
    setCreating(true);
    setFailed(null);
    try {
      const response = await fetch("/api/boards", { method: "POST" });
      if (await isQuotaResponse(response)) {
        setCreating(false);
        setFailed("quota");
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const { code } = (await response.json()) as { code: string };
      location.assign(`/b/${code}`);
    } catch {
      setCreating(false);
      setFailed("error");
    }
  }

  return (
    <main className="landing">
      <img className="logo" src="/logo.png" alt="" width={160} height={160} />
      <h1>Moonpil</h1>
      <p className="tagline">{t("tagline")}</p>
      <button className="button primary" onClick={createBoard} disabled={creating}>
        {creating ? t("creating") : t("newBoard")}
      </button>
      {failed === "error" && <p className="error">{t("createFailed")}</p>}
      {failed === "quota" && (
        <p className="error quota-message">
          {t("quotaExhausted")}
          <QuotaNext />
        </p>
      )}

      {/* 처음 쓰는 사람을 위한 안내 (F14). 등록은 한 번, 그 뒤로는 보드마다 연결 문장을 붙여넣는다. */}
      <section className="howto">
        <h2>{t("guideTitle")}</h2>
        <ol>
          <li>
            <p>{t("guideStep1")}</p>
            <CopyLine code value={`claude mcp add --scope user --transport http moonpil ${location.origin}/mcp`} />
            <p className="howto-note">{t("guideStep1Note")}</p>
          </li>
          <li>
            <p>{t("guideStep2")}</p>
          </li>
          <li>
            <p>{t("guideStep3")}</p>
            <p className="howto-example">{t("guideExample")}</p>
          </li>
        </ol>
        <p className="howto-note">{t("guideExpiry")}</p>
      </section>

      <button className="lang-switch" onClick={() => switchLang(lang === "ko" ? "en" : "ko")}>
        {lang === "ko" ? "English" : "한국어"}
      </button>
    </main>
  );
}

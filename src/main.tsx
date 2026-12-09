import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import Landing from "./Landing";
import { lang, t } from "./i18n";
import "./theme.css";
import "./styles.css";

// 캔버스는 무거우므로 보드 화면에서만 불러온다.
const BoardPage = lazy(() => import("./BoardPage"));

document.documentElement.lang = lang;

const boardRoute = location.pathname.match(/^\/b\/([a-z0-9]+)\/?$/);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {boardRoute ? (
      <Suspense
        fallback={
          <main className="notice">
            <p>{t("checking")}</p>
          </main>
        }
      >
        <BoardPage code={boardRoute[1]} />
      </Suspense>
    ) : (
      <Landing />
    )}
  </StrictMode>,
);

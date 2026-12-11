import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import Landing from "./Landing";
import { lang, t } from "./i18n";
import { LIBRARY_RETURN_PATH, libraryReturnTarget } from "./library";
import "./theme.css";
import "./styles.css";

// 캔버스는 무거우므로 보드 화면에서만 불러온다.
const BoardPage = lazy(() => import("./BoardPage"));

document.documentElement.lang = lang;

// 공개 라이브러리 사이트에서 "추가"를 누르면 이 주소로 돌아온다. 보던 보드로 보낸다.
if (location.pathname === LIBRARY_RETURN_PATH) location.replace(libraryReturnTarget(location.hash));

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

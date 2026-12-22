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

// 보드의 주소는 곧 열쇠이므로 검색에 실리면 안 된다. 서버도 같은 뜻의 헤더를 붙인다(public/_headers).
// 탭의 이름은 첫 화면의 긴 제목 대신 짧게 둔다.
if (boardRoute) {
  document.title = "Moonpil";
  const robots = document.createElement("meta");
  robots.name = "robots";
  robots.content = "noindex, nofollow";
  document.head.append(robots);
}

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

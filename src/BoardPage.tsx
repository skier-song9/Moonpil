import { useEffect, useRef, useState } from "react";
import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  reconcileElements,
  restoreElements,
  useHandleLibrary,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import { BoardSync, type SyncStatus } from "./sync";
import { RegionSnapshots, ensureRegionNames, listRegions, type RegionInfo } from "./regions";
import { handleAgentRequest } from "./agentDraw";
import { BoardFiles, openFile } from "./files";
import { LIBRARY_RETURN_PATH, installDefaultLibraries, libraryAdapter, rememberBoard } from "./library";
import { ConnectMenu, ExpiredBanner, FullBanner, QuotaBanner, QuotaNext, RegionMenu, SyncBadge } from "./panels";
import { StartGuide } from "./guide";
import { isQuotaResponse } from "./quota";
import { excalidrawLangCode, lang, switchLang, t, type Lang } from "./i18n";

type BoardState = "checking" | "ok" | "missing" | "quota" | "error";

export default function BoardPage({ code }: { code: string }) {
  const [boardState, setBoardState] = useState<BoardState>("checking");
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const [quota, setQuota] = useState(false);
  const [regions, setRegions] = useState<RegionInfo[]>([]);
  const [openMenu, setOpenMenu] = useState<"regions" | "connect" | "status" | null>(null);
  const syncRef = useRef<BoardSync | null>(null);
  const snapshotsRef = useRef<RegionSnapshots | null>(null);
  const filesRef = useRef<BoardFiles | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // 서버의 내용을 한 번 다 받은 뒤에만 영역을 올린다. 그 전의 빈 화면을 올리면 안 된다.
  const loadedRef = useRef(false);

  // 라이브러리를 이 브라우저에 저장하고, 공개 라이브러리 사이트에서 "추가"를 눌러 돌아왔을 때 받아 넣는다.
  useHandleLibrary({ excalidrawAPI: api, adapter: libraryAdapter });
  // 기본 묶음은 보드가 뜬 뒤에 받는다. 저장해 둔 라이브러리를 먼저 읽게 잠깐 기다린다.
  useEffect(() => {
    if (!api) return;
    const timer = setTimeout(() => void installDefaultLibraries(api), 1500);
    return () => clearTimeout(timer);
  }, [api]);
  useEffect(() => {
    const remember = () => {
      if (!document.hidden) rememberBoard(code);
    };
    remember();
    window.addEventListener("focus", remember);
    document.addEventListener("visibilitychange", remember);
    return () => {
      window.removeEventListener("focus", remember);
      document.removeEventListener("visibilitychange", remember);
    };
  }, [code]);
  const regionsKeyRef = useRef("");

  // 열린 패널은 그 밖을 누르면 닫힌다. 버튼과 패널을 함께 감싼 .menu 안을 누른 것은 그쪽이 처리한다.
  // 시작 가이드의 "다음"을 누를 때도 닫지 않는다. 가이드가 열어 보라고 한 패널이 닫히면 안 된다.
  // 캔버스가 누름을 가로채도 들리도록, 그리고 펜과 손가락에도 듣도록 pointerdown을 캡처 단계에서 듣는다.
  useEffect(() => {
    if (!openMenu) return;
    const closeIfOutside = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".menu, .start-guide")) return;
      setOpenMenu(null);
    };
    document.addEventListener("pointerdown", closeIfOutside, true);
    return () => document.removeEventListener("pointerdown", closeIfOutside, true);
  }, [openMenu]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/boards/${code}`)
      .then(async (response) => {
        const quotaNow = await isQuotaResponse(response);
        if (cancelled) return;
        setBoardState(response.ok ? "ok" : response.status === 404 ? "missing" : quotaNow ? "quota" : "error");
      })
      .catch(() => {
        if (!cancelled) setBoardState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  useEffect(() => {
    if (boardState !== "ok" || !api) return;
    const snapshots = new RegionSnapshots(code, api, () => setFull(true), () => setQuota(true));
    const files = new BoardFiles(code, api, () => setFull(true), () => setQuota(true));
    const sync = new BoardSync(code, {
      onRemote: (remote) => {
        const local = api.getSceneElementsIncludingDeleted();
        const localById = new Map(local.map((element) => [element.id, element]));
        // 서버는 지운 요소를 내용 없이 줄여 저장한다(F16). 그것이 이 화면의 요소를 덮으면, 되돌리기로
        // 살린 획이 점 하나로 돌아온다. 화면에 같은 요소가 있으면 그 내용에 "지웠다"는 것만 얹는다.
        const fuller = remote.map((element) => {
          const mine = localById.get(element.id);
          if (!element.isDeleted || !mine) return element;
          return {
            ...mine,
            version: element.version,
            versionNonce: element.versionNonce,
            isDeleted: true,
            updated: element.updated,
            index: element.index ?? mine.index,
          };
        });
        const merged = reconcileElements(
          local,
          restoreElements(fuller, null) as RemoteExcalidrawElement[],
          api.getAppState(),
        );
        // 서버에서 온 변경은 되돌리기(undo) 기록에 넣지 않는다.
        api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
      },
      onStatus: (next) => {
        setStatus(next);
        if (next === "expired") {
          // 보드가 서버에서 지워졌다. 더 올리지 않는다. 화면의 내용은 내보낼 수 있게 남겨 둔다.
          loadedRef.current = false;
          snapshots.stop();
          files.stop();
          return;
        }
        if (next === "connected") {
          // 다시 연결되었으면 한도가 풀린 것이다. 아직이면 저장할 때 다시 알려 온다.
          setQuota(false);
          loadedRef.current = true;
          snapshots.schedule();
        }
      },
      onExpiry: setExpiresAt,
      onBoardFull: () => setFull(true),
      onQuota: () => setQuota(true),
      onSnapshotRequest: () => {
        ensureRegionNames(api);
        return snapshots.runNow();
      },
      onDraw: (request) => handleAgentRequest(api, request),
    });
    syncRef.current = sync;
    snapshotsRef.current = snapshots;
    filesRef.current = files;
    sync.start(() => api.getSceneElementsIncludingDeleted());
    // 화면이 가려지거나 기기가 잠들기 직전에, 아직 올리지 않은 영역을 올려 본다.
    // 잠드는 동안 끝나지 못할 수 있으므로 기대지는 않는다 (서버가 에이전트에게 그럴 수 있다고 알린다).
    const uploadBeforeHidden = () => {
      if (document.visibilityState === "hidden" && loadedRef.current) void snapshots.runNow();
    };
    document.addEventListener("visibilitychange", uploadBeforeHidden);
    return () => {
      document.removeEventListener("visibilitychange", uploadBeforeHidden);
      syncRef.current = null;
      snapshotsRef.current = null;
      filesRef.current = null;
      loadedRef.current = false;
      snapshots.stop();
      files.stop();
      sync.stop();
    };
  }, [boardState, api, code]);

  if (boardState !== "ok") {
    const message =
      boardState === "checking"
        ? t("checking")
        : boardState === "missing"
          ? t("boardMissing")
          : boardState === "quota"
            ? t("quotaExhausted")
            : t("boardError");
    return (
      <main className="notice">
        <p className={boardState === "quota" ? "quota-message" : undefined}>
          {message}
          {boardState === "quota" && <QuotaNext />}
        </p>
        {boardState !== "checking" && (
          <a className="button" href="/">
            {t("backHome")}
          </a>
        )}
      </main>
    );
  }

  return (
    <div className="board">
      <Excalidraw
        excalidrawAPI={setApi}
        libraryReturnUrl={`${location.origin}${LIBRARY_RETURN_PATH}`}
        langCode={excalidrawLangCode}
        // 보드는 화면 전체가 캔버스다. 이것이 없으면 초점이 캔버스 밖에 있을 때(막 열었을 때, 위쪽 메뉴를 쓴 뒤)
        // 숫자·글자 단축키가 듣지 않는다. 입력란에서 누른 글자는 Excalidraw가 스스로 걸러 낸다.
        handleKeyboardGlobally
        onChange={(elements, _appState, files) => {
          syncRef.current?.localChanged(elements);
          filesRef.current?.sync(elements, files);
          if (!api) return;
          if (loadedRef.current) snapshotsRef.current?.schedule();
          // 이 콜백 안에서 바로 화면을 고치면 Excalidraw의 갱신과 겹치므로 한 박자 미룬다.
          queueMicrotask(() => {
            ensureRegionNames(api);
            const next = listRegions(api);
            const key = next.map((region) => `${region.id}=${region.name}`).join("|");
            if (key !== regionsKeyRef.current) {
              regionsKeyRef.current = key;
              setRegions(next);
            }
          });
        }}
        renderTopRightUI={() => (
          <>
            {api && (
              <RegionMenu
                api={api}
                regions={regions}
                open={openMenu === "regions"}
                onToggle={(open) => setOpenMenu(open ? "regions" : null)}
              />
            )}
            <ConnectMenu
              code={code}
              open={openMenu === "connect"}
              onToggle={(open) => setOpenMenu(open ? "connect" : null)}
            />
            <SyncBadge
              status={status}
              expiresAt={expiresAt}
              open={openMenu === "status"}
              onToggle={(open) => setOpenMenu(open ? "status" : null)}
            />
          </>
        )}
      >
        <MainMenu>
          {/* Excalidraw의 "열기"는 보드를 저장한 파일만 받는다. 일반 이미지도 받도록 바꿔 넣는다. */}
          <MainMenu.Item icon={<OpenIcon />} onSelect={() => fileInputRef.current?.click()}>
            {t("open")}
          </MainMenu.Item>
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.Separator />
          {/* 언어. Excalidraw의 언어 목록과 같은 모양을 쓰되, Moonpil이 지원하는 두 언어만 둔다. */}
          <MainMenu.ItemCustom>
            <select
              className="dropdown-select dropdown-select__language"
              style={{ width: "100%" }}
              aria-label={t("language")}
              value={lang}
              onChange={(event) => switchLang(event.target.value as Lang)}
            >
              <option value="ko">한국어</option>
              <option value="en">English</option>
            </select>
          </MainMenu.ItemCustom>
        </MainMenu>
      </Excalidraw>
      {api && <StartGuide />}
      {status === "expired" && <ExpiredBanner />}
      {status !== "expired" && quota && <QuotaBanner onClose={() => setQuota(false)} />}
      {status !== "expired" && !quota && full && <FullBanner onClose={() => setFull(false)} />}
      <input
        ref={fileInputRef}
        className="file-input"
        type="file"
        accept="image/*,.excalidraw,.json,application/json"
        aria-label={t("open")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // 같은 파일을 다시 고를 수 있게 비운다.
          event.target.value = "";
          if (file && api) void openFile(api, file);
        }}
      />
    </div>
  );
}

function OpenIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
      <path d="M2.5 6.5V15a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V7.5a1 1 0 0 0-1-1H10L8.2 4.4a1 1 0 0 0-.76-.35H3.5a1 1 0 0 0-1 1v1.45Z" strokeLinejoin="round" />
    </svg>
  );
}

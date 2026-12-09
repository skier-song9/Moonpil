import { useEffect, useRef, useState } from "react";
import {
  CaptureUpdateAction,
  Excalidraw,
  reconcileElements,
  restoreElements,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import { BoardSync, type SyncStatus } from "./sync";
import { RegionSnapshots, ensureRegionNames, listRegions, renameRegion, type RegionInfo } from "./regions";
import { excalidrawLangCode, t } from "./i18n";

type BoardState = "checking" | "ok" | "missing" | "error";

export default function BoardPage({ code }: { code: string }) {
  const [boardState, setBoardState] = useState<BoardState>("checking");
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [regions, setRegions] = useState<RegionInfo[]>([]);
  const syncRef = useRef<BoardSync | null>(null);
  const snapshotsRef = useRef<RegionSnapshots | null>(null);
  // 서버의 내용을 한 번 다 받은 뒤에만 영역을 올린다. 그 전의 빈 화면을 올리면 안 된다.
  const loadedRef = useRef(false);
  const regionsKeyRef = useRef("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/boards/${code}`)
      .then((response) => {
        if (cancelled) return;
        setBoardState(response.ok ? "ok" : response.status === 404 ? "missing" : "error");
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
    const snapshots = new RegionSnapshots(code, api);
    const sync = new BoardSync(code, {
      onRemote: (remote) => {
        const merged = reconcileElements(
          api.getSceneElementsIncludingDeleted(),
          restoreElements(remote, null) as RemoteExcalidrawElement[],
          api.getAppState(),
        );
        // 서버에서 온 변경은 되돌리기(undo) 기록에 넣지 않는다.
        api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
      },
      onStatus: (next) => {
        setStatus(next);
        if (next === "connected") {
          loadedRef.current = true;
          snapshots.schedule();
        }
      },
    });
    syncRef.current = sync;
    snapshotsRef.current = snapshots;
    sync.start(() => api.getSceneElementsIncludingDeleted());
    return () => {
      syncRef.current = null;
      snapshotsRef.current = null;
      loadedRef.current = false;
      snapshots.stop();
      sync.stop();
    };
  }, [boardState, api, code]);

  if (boardState !== "ok") {
    const message =
      boardState === "checking" ? t("checking") : boardState === "missing" ? t("boardMissing") : t("boardError");
    return (
      <main className="notice">
        <p>{message}</p>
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
        langCode={excalidrawLangCode}
        onChange={(elements) => {
          syncRef.current?.localChanged(elements);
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
            {api && <RegionMenu api={api} regions={regions} />}
            <SyncBadge status={status} />
          </>
        )}
      />
    </div>
  );
}

function RegionMenu({ api, regions }: { api: ExcalidrawImperativeAPI; regions: RegionInfo[] }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; failed: boolean } | null>(null);

  function close() {
    setOpen(false);
    setEditing(null);
  }

  function drawRegion() {
    close();
    api.setActiveTool({ type: "frame" });
  }

  function showRegion(id: string) {
    close();
    const frame = api.getSceneElements().find((element) => element.id === id);
    if (frame) api.scrollToContent(frame, { fitToViewport: true, viewportZoomFactor: 0.8, animate: true });
  }

  function showAll() {
    close();
    api.scrollToContent(undefined, { fitToContent: true, animate: true });
  }

  function saveName() {
    if (!editing) return;
    if (renameRegion(api, editing.id, editing.name)) {
      setEditing(null);
    } else {
      setEditing({ ...editing, failed: true });
    }
  }

  return (
    <div className="region-menu">
      <button className="top-button" onClick={() => (open ? close() : setOpen(true))} aria-expanded={open}>
        # {t("regions")}
        {regions.length > 0 && <span className="count">{regions.length}</span>}
      </button>
      {open && (
        <div className="region-panel">
          <button className="region-new" onClick={drawRegion}>
            ＋ {t("newRegion")}
          </button>
          {regions.length === 0 ? (
            <p className="region-help">{t("noRegions")}</p>
          ) : (
            <>
              <ul>
                {regions.map((region) =>
                  editing?.id === region.id ? (
                    <li key={region.id}>
                      <form
                        className="region-rename"
                        onSubmit={(event) => {
                          event.preventDefault();
                          saveName();
                        }}
                      >
                        <span aria-hidden="true">#</span>
                        <input
                          autoFocus
                          value={editing.name}
                          aria-label={t("rename")}
                          onChange={(event) => setEditing({ id: region.id, name: event.target.value, failed: false })}
                          onKeyDown={(event) => {
                            // 캔버스의 단축키로 넘어가지 않게 한다.
                            event.stopPropagation();
                            if (event.key === "Escape") setEditing(null);
                          }}
                        />
                        <button type="submit">{t("renameSave")}</button>
                      </form>
                      {editing.failed && <p className="region-error">{t("renameTaken")}</p>}
                    </li>
                  ) : (
                    <li key={region.id} className="region-row">
                      <button className="region-name" onClick={() => showRegion(region.id)}>
                        #{region.name}
                      </button>
                      <button
                        className="region-edit"
                        aria-label={`${t("rename")}: ${region.name}`}
                        onClick={() => setEditing({ id: region.id, name: region.name, failed: false })}
                      >
                        ✎
                      </button>
                    </li>
                  ),
                )}
                <li className="region-row">
                  <button className="region-name" onClick={showAll}>
                    #all <span className="muted">· {t("wholeBoard")}</span>
                  </button>
                </li>
              </ul>
              <p className="region-help">{t("regionsHelp")}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SyncBadge({ status }: { status: SyncStatus }) {
  const label =
    status === "connected" ? t("statusConnected") : status === "connecting" ? t("statusConnecting") : t("statusOffline");
  return (
    <div className={`sync-badge sync-${status}`} role="status">
      <span className="sync-dot" aria-hidden="true" />
      {label}
    </div>
  );
}

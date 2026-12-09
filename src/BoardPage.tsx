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
import { RegionSnapshots, ensureRegionNames, listRegions, type RegionInfo } from "./regions";
import { drawAgentShapes } from "./agentDraw";
import { ConnectMenu, RegionMenu, SyncBadge } from "./panels";
import { excalidrawLangCode, t } from "./i18n";

type BoardState = "checking" | "ok" | "missing" | "error";

export default function BoardPage({ code }: { code: string }) {
  const [boardState, setBoardState] = useState<BoardState>("checking");
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [regions, setRegions] = useState<RegionInfo[]>([]);
  const [openMenu, setOpenMenu] = useState<"regions" | "connect" | null>(null);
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
      onSnapshotRequest: () => {
        ensureRegionNames(api);
        return snapshots.runNow();
      },
      onDraw: (request) => drawAgentShapes(api, request),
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
            <SyncBadge status={status} />
          </>
        )}
      />
    </div>
  );
}

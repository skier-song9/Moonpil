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
import { excalidrawLangCode, t } from "./i18n";

type BoardState = "checking" | "ok" | "missing" | "error";

export default function BoardPage({ code }: { code: string }) {
  const [boardState, setBoardState] = useState<BoardState>("checking");
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const syncRef = useRef<BoardSync | null>(null);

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
      onStatus: setStatus,
    });
    syncRef.current = sync;
    sync.start(() => api.getSceneElementsIncludingDeleted());
    return () => {
      syncRef.current = null;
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
        onChange={(elements) => syncRef.current?.localChanged(elements)}
        renderTopRightUI={() => <SyncBadge status={status} />}
      />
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

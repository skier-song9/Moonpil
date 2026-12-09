import { useEffect, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { renameRegion, type RegionInfo } from "./regions";
import type { SyncStatus } from "./sync";
import { t } from "./i18n";

// ---- 영역 메뉴 -----------------------------------------------------------------

export function RegionMenu({
  api,
  regions,
  open,
  onToggle,
}: {
  api: ExcalidrawImperativeAPI;
  regions: RegionInfo[];
  open: boolean;
  onToggle(open: boolean): void;
}) {
  const [editing, setEditing] = useState<{ id: string; name: string; failed: boolean } | null>(null);

  useEffect(() => {
    if (!open) setEditing(null);
  }, [open]);

  function drawRegion() {
    onToggle(false);
    api.setActiveTool({ type: "frame" });
  }

  function showRegion(id: string) {
    onToggle(false);
    const frame = api.getSceneElements().find((element) => element.id === id);
    if (frame) api.scrollToContent(frame, { fitToViewport: true, viewportZoomFactor: 0.8, animate: true });
  }

  function showAll() {
    onToggle(false);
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
    <div className="menu region-menu">
      <button className="top-button" onClick={() => onToggle(!open)} aria-expanded={open}>
        # {t("regions")}
        {regions.length > 0 && <span className="count">{regions.length}</span>}
      </button>
      {open && (
        <div className="panel region-panel">
          <button className="region-new" onClick={drawRegion}>
            ＋ {t("newRegion")}
          </button>
          {regions.length === 0 ? (
            <p className="panel-help">{t("noRegions")}</p>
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
              <p className="panel-help">{t("regionsHelp")}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---- 에이전트 연결 -------------------------------------------------------------

/** 클립보드에 쓴다. 보안 연결(https)이 아니면 최신 방식이 막혀 있어 옛 방식으로 돌아간다. */
async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // 아래의 옛 방식으로 넘어간다.
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, value.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function CopyLine({ value, code = false }: { value: string; code?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-line">
      <span className={code ? "copy-value mono" : "copy-value"}>{value}</span>
      <button
        onClick={async () => {
          if (await copyText(value)) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }
        }}
      >
        {copied ? t("copied") : t("copy")}
      </button>
    </div>
  );
}

type PairState = { status: "loading" } | { status: "failed" } | { status: "ready"; code: string };

export function ConnectMenu({ code, open, onToggle }: { code: string; open: boolean; onToggle(open: boolean): void }) {
  const [pair, setPair] = useState<PairState>({ status: "loading" });

  // 패널을 열 때마다 새 짧은 코드를 받는다.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPair({ status: "loading" });
    fetch(`/api/boards/${code}/pair`, { method: "POST" })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as { code: string };
        if (!cancelled) setPair({ status: "ready", code: body.code });
      })
      .catch(() => {
        if (!cancelled) setPair({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [open, code]);

  return (
    <div className="menu connect-menu">
      <button className="top-button accent" onClick={() => onToggle(!open)} aria-expanded={open}>
        {t("connectAgent")}
      </button>
      {open && (
        <div className="panel connect-panel">
          <h2>{t("connectSessionTitle")}</h2>
          <p className="panel-help">{t("connectSessionHelp")}</p>
          {pair.status === "loading" && <p className="panel-help">{t("connectLoading")}</p>}
          {pair.status === "failed" && <p className="region-error">{t("connectFailed")}</p>}
          {pair.status === "ready" && (
            <>
              <p className="pair-code" aria-label="code">
                {pair.code}
              </p>
              <CopyLine value={t("connectSentence").replace("{code}", pair.code)} />
            </>
          )}
          <p className="panel-help">{t("connectThen")}</p>
          <h2>{t("connectSetupTitle")}</h2>
          <p className="panel-help">{t("connectSetupHelp")}</p>
          <CopyLine code value={`claude mcp add --scope user --transport http pilgi ${location.origin}/mcp`} />
        </div>
      )}
    </div>
  );
}

// ---- 연결 상태 -----------------------------------------------------------------

export function SyncBadge({ status }: { status: SyncStatus }) {
  const label =
    status === "connected" ? t("statusConnected") : status === "connecting" ? t("statusConnecting") : t("statusOffline");
  return (
    <div className={`sync-badge sync-${status}`} role="status">
      <span className="sync-dot" aria-hidden="true" />
      {label}
    </div>
  );
}

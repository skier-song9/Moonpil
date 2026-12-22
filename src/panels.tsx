import { useEffect, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { renameRegion, type RegionInfo } from "./regions";
import type { SyncStatus } from "./sync";
import { lang, t } from "./i18n";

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

export function CopyLine({ value, code = false }: { value: string; code?: boolean }) {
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
          <CopyLine code value={`claude mcp add --scope user --transport http moonpil ${location.origin}/mcp`} />
        </div>
      )}
    </div>
  );
}

// ---- 연결 상태 -----------------------------------------------------------------

/** 지워질 시각. 날짜와 시각을 적는다. */
function formatExpiry(expiresAt: number): string {
  return new Intl.DateTimeFormat(lang === "ko" ? "ko-KR" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(expiresAt));
}

/** 남은 시간을 짧게 적는다. 한 시간이 넘으면 시간 단위로 올려서, 아니면 분 단위로. */
function formatLeft(expiresAt: number, now: number): string {
  const minutes = Math.max(0, Math.ceil((expiresAt - now) / 60_000));
  if (minutes >= 60) return t("leftHours").replace("{n}", String(Math.floor(minutes / 60)));
  return t("leftMinutes").replace("{n}", String(minutes));
}

export function SyncBadge({
  status,
  expiresAt,
  open,
  onToggle,
}: {
  status: SyncStatus;
  expiresAt: number | null;
  open: boolean;
  onToggle(open: boolean): void;
}) {
  const label =
    status === "connected"
      ? t("statusConnected")
      : status === "connecting"
        ? t("statusConnecting")
        : status === "expired"
          ? t("statusExpired")
          : t("statusOffline");
  const showExpiry = expiresAt !== null && status !== "expired";
  // 남은 시간이 바뀌어 보이도록 1분마다 다시 그린다.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!showExpiry) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [showExpiry, expiresAt]);
  return (
    <div className="menu status-menu">
      <button
        className={`sync-badge sync-${status}`}
        role="status"
        onClick={() => onToggle(!open)}
        aria-expanded={open}
      >
        <span className="sync-dot" aria-hidden="true" />
        {label}
        {showExpiry && (
          <span className="sync-expiry">{formatLeft(expiresAt, now)}</span>
        )}
      </button>
      {open && (
        <div className="panel status-panel">
          <h2>{t("expiryTitle")}</h2>
          <p className="panel-help">{t("expiryHelp")}</p>
          {showExpiry && (
            <p className="expiry-time">{t("expiryAt").replace("{time}", formatExpiry(expiresAt))}</p>
          )}
          <p className="panel-help">{t("expiryKeep")}</p>
        </div>
      )}
    </div>
  );
}

/** 보드가 크기 한도에 닿아 일부가 저장되지 않았을 때. */
export function FullBanner({ onClose }: { onClose(): void }) {
  return (
    <div className="expired-banner" role="alert">
      {t("boardFull")}
      <button className="banner-close" onClick={onClose} aria-label={t("close")}>
        ×
      </button>
    </div>
  );
}

const REPO = "https://github.com/skier-song9/Moonpil";

/** 무료 한도가 다시 채워지는 때. 한도는 UTC 0시에 풀리므로, 다음 UTC 0시를 보는 사람의 시각으로 적는다. */
function quotaResetTime(): string {
  const next = new Date();
  next.setUTCHours(24, 0, 0, 0);
  return new Intl.DateTimeFormat(lang === "ko" ? "ko-KR" : "en-US", { hour: "numeric", minute: "2-digit" }).format(next);
}

/**
 * 한도 안내 뒤에 붙이는 것: 언제 다시 되는지와, 기다리지 않고 할 수 있는 두 가지.
 * 저장소에서 소식을 받거나, 자기 컴퓨터에서 돌린다(그러면 이 서비스의 한도를 쓰지 않는다).
 * 쓰던 보드를 떠나지 않도록 새 탭으로 연다.
 */
export function QuotaNext() {
  const selfHost = lang === "ko" ? `${REPO}/blob/main/README.ko.md#개발` : `${REPO}#development`;
  return (
    <span className="quota-next">
      {t("quotaReset").replace("{time}", quotaResetTime())}{" "}
      <a href={REPO} target="_blank" rel="noreferrer">
        {t("quotaFollow")}
      </a>
      {" · "}
      <a href={selfHost} target="_blank" rel="noreferrer">
        {t("quotaSelfHost")}
      </a>
    </span>
  );
}

/** 오늘의 무료 한도를 다 써서 서버가 저장하지 못할 때. 화면의 내용은 남아 있다. */
export function QuotaBanner({ onClose }: { onClose(): void }) {
  return (
    <div className="expired-banner quota-banner" role="alert">
      {t("quotaExhausted")}
      {/* 닫기 단추는 안내문의 끝줄에 붙는다. 그 뒤에 두어야 단추가 혼자 아랫줄로 밀리지 않는다. */}
      <button className="banner-close" onClick={onClose} aria-label={t("close")}>
        ×
      </button>
      <QuotaNext />
    </div>
  );
}

/** 열어 둔 사이에 보드가 만료되었을 때. 화면의 내용은 남아 있으니 내보내라고 알린다. */
export function ExpiredBanner() {
  return (
    <div className="expired-banner" role="alert">
      {t("expiredBanner")}
    </div>
  );
}

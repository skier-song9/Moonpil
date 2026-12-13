import type { LibraryPersistenceAdapter } from "@excalidraw/excalidraw/data/library";
import type { ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import defaultLibraries from "virtual:moonpil-libraries";

// 라이브러리(자주 쓰는 도형 묶음)를 이 브라우저에 저장한다.
// 보드가 아니라 기기에 딸린 것이다. 보드는 24시간 뒤 사라지지만 라이브러리는 남는다.
// 묶음 하나가 수 MB일 수 있어서 localStorage가 아니라 IndexedDB를 쓴다.

const DATABASE = "moonpil";
const STORE = "library";
const KEY = "items";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(STORE, mode);
        const request = work(transaction.objectStore(STORE));
        transaction.oncomplete = () => {
          database.close();
          resolve(request.result);
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error);
        };
      }),
  );
}

export const libraryAdapter: LibraryPersistenceAdapter = {
  async load() {
    try {
      const libraryItems = await run<LibraryItems | undefined>("readonly", (store) => store.get(KEY));
      return libraryItems ? { libraryItems } : null;
    } catch {
      // 사생활 보호 모드처럼 저장소를 못 쓰는 곳에서는 빈 라이브러리로 시작한다.
      return null;
    }
  },
  async save({ libraryItems }) {
    await run("readwrite", (store) => store.put(libraryItems, KEY));
  },
};

// "라이브러리 둘러보기"는 공개 라이브러리 사이트(libraries.excalidraw.com)를 열면서 돌아올 주소를 넘긴다.
// 보드 주소에는 보드에 들어가는 코드가 들어 있으므로 그대로 넘기지 않는다.
// 대신 코드가 없는 주소(/library-return)를 넘기고, 돌아왔을 때 이 기기에서 마지막으로 보던 보드로 보낸다.

const LAST_BOARD_KEY = "moonpil:lastBoard";
export const LIBRARY_RETURN_PATH = "/library-return";

/** 지금 보고 있는 보드를 적어 둔다. 탭이 여러 개면 마지막으로 본 탭의 보드가 남는다. */
export function rememberBoard(code: string): void {
  try {
    localStorage.setItem(LAST_BOARD_KEY, code);
  } catch {
    // 저장소를 못 쓰면 돌아올 때 첫 화면으로 간다.
  }
}

/** 라이브러리 사이트에서 돌아왔을 때 갈 주소. 추가할 묶음의 정보(# 뒤)는 그대로 넘긴다. */
export function libraryReturnTarget(hash: string): string {
  let code: string | null = null;
  try {
    code = localStorage.getItem(LAST_BOARD_KEY);
  } catch {
    code = null;
  }
  return code && /^[a-z0-9]+$/.test(code) ? `/b/${code}${hash}` : "/";
}

// ---- 처음부터 가지고 시작하는 묶음 ----
// public/libraries의 묶음을 이 브라우저의 라이브러리에 한 번 넣는다.
// 넣은 묶음은 적어 두고 다시 넣지 않는다. 사용자가 지운 도형이 다음에 열 때 되살아나지 않게 하기 위해서다.
// 묶음 파일의 내용이 바뀌거나 새 묶음이 생기면 그것만 다시 넣는다 (이미 있는 도형은 겹쳐 들어가지 않는다).

const DEFAULTS_KEY = "moonpil:defaultLibraries";
let installing = false;

function installedDefaults(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DEFAULTS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** 아직 안 넣은 기본 묶음을 받아 라이브러리에 넣는다. 보드를 여는 일을 막지 않도록 뒤에서 하나씩 한다. */
export async function installDefaultLibraries(api: ExcalidrawImperativeAPI): Promise<void> {
  if (installing) return;
  installing = true;
  try {
    const installed = installedDefaults();
    const missing = defaultLibraries.filter((library) => !installed.includes(`${library.file}@${library.hash}`));
    // 받는 것은 한꺼번에, 넣는 것은 목록의 순서대로 한다 (나중에 넣은 것이 패널의 위에 온다).
    const downloads = missing.map((library) =>
      fetch(`/libraries/${encodeURIComponent(library.file)}?v=${library.hash}`)
        .then((response) => (response.ok ? response.blob() : null))
        .catch(() => null),
    );
    for (const [index, library] of missing.entries()) {
      try {
        const blob = await downloads[index];
        if (!blob) continue;
        await api.updateLibrary({ libraryItems: blob, merge: true, defaultStatus: "published", openLibraryMenu: false });
        installed.push(`${library.file}@${library.hash}`);
        localStorage.setItem(DEFAULTS_KEY, JSON.stringify(installed));
      } catch {
        // 받지 못했거나 적어 두지 못했으면 다음에 보드를 열 때 다시 한다.
      }
    }
  } finally {
    installing = false;
  }
}

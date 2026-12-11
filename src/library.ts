import type { LibraryPersistenceAdapter } from "@excalidraw/excalidraw/data/library";
import type { LibraryItems } from "@excalidraw/excalidraw/types";

// 라이브러리(자주 쓰는 도형 묶음)를 이 브라우저에 저장한다.
// 보드가 아니라 기기에 딸린 것이다. 보드는 12시간 뒤 사라지지만 라이브러리는 남는다.
// 묶음 하나가 수 MB일 수 있어서 localStorage가 아니라 IndexedDB를 쓴다.

const DATABASE = "pilgi";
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

const LAST_BOARD_KEY = "pilgi:lastBoard";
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

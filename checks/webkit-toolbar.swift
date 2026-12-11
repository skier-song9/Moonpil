// Safari(WebKit)에서 숫자 단축키로 도구를 바꿀 때 툴바의 아이콘이 따라 칠해지는가.
//
// Safari 27.0.1의 WebKit에는, 지금 도구보다 뒤에 있는 도구를 단축키로 고르면 아이콘이 칠해지지 않는
// 버그가 있다 (src/theme.css의 맨 아래 설명). 다른 확인들이 쓰는 Chrome에서는 이 버그가 나지 않으므로,
// macOS에 들어 있는 WebKit(Safari와 같은 엔진)을 직접 띄워서 본다. macOS와 Xcode 명령줄 도구가 필요하다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              swiftc -O checks/webkit-toolbar.swift -o /tmp/webkit-toolbar && /tmp/webkit-toolbar [주소]
import AppKit
import WebKit

setvbuf(stdout, nil, _IONBF, 0)
let base = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "http://127.0.0.1:8788"
// 뒤로 가는 것, 앞으로 가는 것, 건너뛰는 것을 섞는다.
let keys = ["2", "3", "5", "4", "8", "2", "7", "1", "0", "9", "6", "0", "1"]

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860), styleMask: [.titled], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
window.contentView!.addSubview(web)
window.orderBack(nil)

@MainActor func js(_ script: String) async -> String {
  await withCheckedContinuation { done in
    web.evaluateJavaScript(script) { value, error in
      done.resume(returning: error.map { "JS error: \($0.localizedDescription)" } ?? String(describing: value ?? "nil"))
    }
  }
}
func wait(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }

// 켜진 라디오(도구)와, 실제로 칠해진 아이콘을 각각 읽는다.
let read = """
(() => {
  const radios = [...document.querySelectorAll('.App-toolbar input[type=radio]')];
  const short = (i) => i.dataset.testid.replace('toolbar-', '');
  const checked = radios.filter((i) => i.checked).map(short).join();
  const painted = radios.filter((i) => getComputedStyle(i.nextElementSibling).backgroundColor !== 'rgba(0, 0, 0, 0)').map(short).join();
  return checked + '|' + painted;
})()
"""

Task { @MainActor in
  web.load(URLRequest(url: URL(string: base)!))
  await wait(2)
  _ = await js("document.querySelector('button.primary').click(); 1")
  var ready = false
  for _ in 0..<40 where !ready {
    ready = await js("!!document.querySelector('.sync-connected') && !!document.querySelector('.excalidraw canvas.interactive')") == "1"
    if !ready { await wait(0.5) }
  }
  guard ready else {
    print("실패  보드가 열리지 않았다 (\(base))")
    exit(1)
  }
  await wait(1)
  var failures = 0
  for key in keys {
    _ = await js("document.dispatchEvent(new KeyboardEvent('keydown', {key: '\(key)', code: 'Digit\(key)', bubbles: true})); document.dispatchEvent(new KeyboardEvent('keyup', {key: '\(key)', code: 'Digit\(key)', bubbles: true})); 1")
    await wait(0.4)
    let parts = await js(read).split(separator: "|", omittingEmptySubsequences: false).map(String.init)
    let ok = parts.count == 2 && !parts[0].isEmpty && parts[0] == parts[1]
    if !ok { failures += 1 }
    print("\(ok ? "통과" : "실패")  \(key)를 누르면 \(parts.first ?? "?") 아이콘이 칠해진다\(ok ? "" : "  (칠해진 것: \(parts.count > 1 && !parts[1].isEmpty ? parts[1] : "없음"))")")
  }
  print(failures == 0 ? "\n모두 통과" : "\n실패 \(failures)건")
  exit(failures == 0 ? 0 : 1)
}
app.run()

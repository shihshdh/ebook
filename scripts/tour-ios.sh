#!/usr/bin/env bash
# iPhone 界面巡检：编一次调试版，在小屏（SE，有 Home 键没刘海）、标准（16 Pro，灵动岛）、大屏（16 Pro Max）
# 三台模拟器上各走一遍 scripts/ios-tour.mjs，16 Pro 再用深色模式走一遍。截图和每屏的检查结果在 release/ios-tour/
set -euo pipefail
cd "$(dirname "$0")/.."
timed() {
  python3 - "$@" <<'PY'
import subprocess, sys
seconds = int(sys.argv[1])
command = sys.argv[2:]
print('+ ' + ' '.join(command), flush=True)
try:
    sys.exit(subprocess.run(command, timeout=seconds).returncode)
except subprocess.TimeoutExpired:
    print('Timed out after %s seconds: %s' % (seconds, ' '.join(command)), file=sys.stderr)
    sys.exit(124)
PY
}
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ebook-ios-tour.XXXXXX")"
ONLY="${1:-}"
PUBLIC=ios/App/App/public
restore_public() {
  if [[ -d "$WORK/original-public" ]]; then
    if [[ -d "$PUBLIC" ]]; then mv "$PUBLIC" "$WORK/used-fixture"; fi
    mv "$WORK/original-public" "$PUBLIC"
  fi
}
DEVICE=''
drop() {
  if [[ -n "$DEVICE" ]]; then
    timed 30 xcrun simctl shutdown "$DEVICE" || true
    timed 30 xcrun simctl delete "$DEVICE" || true
    DEVICE=''
  fi
}
trap 'drop; restore_public; rm -rf "$WORK"' EXIT
# 模拟器刚开机时 simctl launch 偶尔卡住不返回（还在数据迁移、SpringBoard 没缓过来）：超时就结束掉、歇 10 秒再试，最多三次
launch() {
  local attempt
  for attempt in 1 2 3; do
    if timed 90 xcrun simctl launch "$@"; then return 0; fi
    echo "启动第 $attempt 次没成功，重试"
    timed 30 xcrun simctl terminate "$DEVICE" app.librarium.reader || true
    sleep 10
  done
  return 1
}
export EBOOK_SIM_SDK="$(xcrun --sdk iphonesimulator --show-sdk-version)"
RUNTIME="$(xcrun simctl list runtimes -j | node -e '
let s=""; process.stdin.on("data", c=>s+=c); process.stdin.on("end",()=>{
const sdk=process.env.EBOOK_SIM_SDK.split(".").slice(0,2).join(".");
const r=JSON.parse(s).runtimes.filter(r=>r.isAvailable && r.identifier.includes(".iOS-") && r.version.split(".").slice(0,2).join(".")===sdk)
.sort((a,b)=>b.version.localeCompare(a.version,undefined,{numeric:true}))[0];
if(!r) {console.error("No installed simulator matches Xcode SDK " + sdk); process.exit(1);}
console.error("Using " + r.name); console.log(r.identifier);
});')"
# 只在此模拟器 Debug 构建期间交换资源。独立的 covers 诊断继续使用原包。
if [[ "$ONLY" != covers && "$ONLY" != gallery ]]; then
  node scripts/ios-tour-fixture.mjs "$WORK/offline-public"
  mv "$PUBLIC" "$WORK/original-public"
  mv "$WORK/offline-public" "$PUBLIC"
fi
xcodebuild -workspace ios/App/App.xcworkspace -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$WORK/DerivedData" \
  build > "$WORK/build.log" 2>&1 || { tail -80 "$WORK/build.log"; exit 1; }
APP="$WORK/DerivedData/Build/Products/Debug-iphonesimulator/App.app"
restore_public
if [[ "$ONLY" != covers && "$ONLY" != gallery ]]; then
  grep -q '__readerFixture' "$APP/public/index.html" || { echo '调试包不含离线夹具，禁止启动'; exit 1; }
fi
OUT=release/ios-tour
rm -rf "$OUT"; mkdir -p "$OUT"
FAILED=0
tour() {   # 名字 设备类型 外观
  local name="$1" type="$2" appearance="$3"
  if ! xcrun simctl list devicetypes | grep -F "($type)" >/dev/null; then
    echo "没有 $name 对应的 $type"
    if [[ "$ONLY" != covers ]]; then FAILED=1; fi
    return
  fi
  DEVICE="$(xcrun simctl create "EBOOK-$name" "$type" "$RUNTIME")"
  timed 60 xcrun simctl boot "$DEVICE"
  timed 240 xcrun simctl bootstatus "$DEVICE" -b
  timed 30 xcrun simctl ui "$DEVICE" appearance "$appearance" || true
  timed 30 xcrun simctl status_bar "$DEVICE" override --time 9:41 --dataNetwork wifi --wifiMode active --wifiBars 3 \
    --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100 || true
  timed 120 xcrun simctl install "$DEVICE" "$APP"
  launch "$DEVICE" app.librarium.reader -EBOOK_TOUR
  # 刚启动时 CoreSimulator 有时连 ui 查询也会超时。重试后仍由页面断言实际系统外观。
  timed 60 xcrun simctl ui "$DEVICE" appearance "$appearance" || {
    sleep 8
    timed 60 xcrun simctl ui "$DEVICE" appearance "$appearance" || true
  }
  echo "== $name ($type, $appearance)"
  if ! timed 900 node "${4:-scripts/ios-tour.mjs}" "$DEVICE" "$OUT/$name" "$appearance"; then
    FAILED=1
    # App 起不来时留下崩溃报告和系统日志
    mkdir -p "$OUT/$name"
    cp ~/Library/Logs/DiagnosticReports/App*.ips "$OUT/$name/" 2>/dev/null || true
    xcrun simctl spawn "$DEVICE" log show --last 5m --style compact --predicate 'process == "App"' > "$OUT/$name/app.log" 2>&1 || true
  fi
  drop
}
# 不带参数：四台依次走；带名字（CI 里每台一个任务并行跑）：只走那一台。一台机器上连开几台模拟器，后面的常常整个卡死
want() { [[ -z "$ONLY" || "$ONLY" == "$1" ]]; }
want se && tour se com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation light
want 16pro && tour 16pro com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro light
want 16promax && tour 16promax com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro-Max light
want 16pro-dark && tour 16pro-dark com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro dark
# 漫画封面诊断（.github/workflows/ios-covers.yml）：只在点名时走
if [[ "$ONLY" == covers ]]; then tour covers com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro light scripts/ios-cover-probe.mjs; fi
if [[ "$ONLY" == gallery ]]; then tour gallery com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro dark docs/iphone-gallery/capture.mjs; fi
exit $FAILED

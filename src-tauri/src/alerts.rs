//! Optional per-user release alerts. No resident UI, installer or background downloads.
use semver::Version;
use sha2::{Digest, Sha256};
use std::{env, fs, path::{Path, PathBuf}};
use windows::{
    core::{BSTR, HSTRING, Interface},
    Data::Xml::Dom::XmlDocument,
    UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
    Win32::System::{
        Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        TaskScheduler::{
            IExecAction, IRegisteredTask, ITaskDefinition, ITaskFolder, ITaskService, TaskScheduler,
            TASK_CREATE, TASK_LOGON_INTERACTIVE_TOKEN, TASK_UPDATE,
        },
        Variant::VARIANT,
        WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    },
};

const CHECK: &str = "--check-release-alerts";
const REMOVE: &str = "--disable-release-alerts";
const DESCRIPTION: &str = "EBOOK 新版提醒";

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) { unsafe { RoUninitialize(); } }
}

fn init() -> Result<Apartment, String> {
    // Keep WinRT on a worker thread separate from the WebView's STA.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|e| e.to_string())?;
    Ok(Apartment)
}

fn scheduler() -> windows::core::Result<ITaskService> {
    unsafe {
        let service: ITaskService = CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)?;
        let empty = VARIANT::default();
        service.Connect(&empty, &empty, &empty, &empty)?;
        Ok(service)
    }
}

fn xml(path: &str) -> String {
    let path = path.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!(r#"<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<RegistrationInfo><Description>{DESCRIPTION}</Description></RegistrationInfo>
<Triggers><TimeTrigger><Repetition><Interval>PT1H</Interval></Repetition><StartBoundary>2020-01-01T00:00:00</StartBoundary></TimeTrigger></Triggers>
<Principals><Principal id="Reader"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable><ExecutionTimeLimit>PT2M</ExecutionTimeLimit></Settings>
<Actions Context="Reader"><Exec><Command>{path}</Command><Arguments>{CHECK}</Arguments></Exec></Actions>
</Task>"#)
}

// A name alone cannot establish ownership. Inspect the scheduler's parsed
// action, including its target, before updating or removing a task.
fn belongs_to_app(plan: &ITaskDefinition, command: &str) -> windows::core::Result<bool> {
    unsafe {
        let mut description = BSTR::new();
        plan.RegistrationInfo()?.Description(&mut description)?;
        let actions = plan.Actions()?;
        let mut count = 0;
        actions.Count(&mut count)?;
        if description != DESCRIPTION || count != 1 { return Ok(false); }
        let Ok(action) = actions.get_Item(1)?.cast::<IExecAction>() else { return Ok(false); };
        let mut path = BSTR::new();
        let mut arguments = BSTR::new();
        action.Path(&mut path)?;
        action.Arguments(&mut arguments)?;
        Ok(path == command && arguments == CHECK)
    }
}

fn owned_task(root: &ITaskFolder, name: &BSTR, command: &str) -> Result<Option<IRegisteredTask>, String> {
    const READ_ERROR: &str = "无法读取新版提醒任务";
    let task = match unsafe { root.GetTask(name) } {
        Ok(task) => task,
        Err(e) if e.code().0 == 0x80070002u32 as i32 => return Ok(None),
        Err(_) => return Err(READ_ERROR.into()),
    };
    let plan = unsafe { task.Definition() }.map_err(|_| READ_ERROR)?;
    if !belongs_to_app(&plan, command).map_err(|_| READ_ERROR)? {
        return Err("系统已存在其他程序的同名任务".into());
    }
    Ok(Some(task))
}

// Leave the preference intact on scheduler errors, so the user can retry.
fn disable(flag: &Path, remove_task: impl FnOnce() -> Result<(), String>) -> Result<bool, String> {
    remove_task()?;
    match fs::remove_file(flag) {
        Ok(()) => Ok(false),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("无法保存通知偏好".into()),
    }
}

fn dir() -> Result<PathBuf, String> {
    let base = env::var_os("LOCALAPPDATA").ok_or("找不到本机应用数据目录")?;
    Ok(PathBuf::from(base).join("app.librarium.reader").join("release-alerts"))
}

fn notifier() -> windows::core::Result<windows::UI::Notifications::ToastNotifier> {
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from("app.librarium.reader"))
}

fn configure(enable: Option<bool>) -> Result<bool, String> {
    let _apt = init()?;
    let dir = dir()?;
    let flag = dir.join("enabled");
    if enable.is_none() && !flag.exists() { return Ok(false); }
    let id = Sha256::digest(dir.as_os_str().as_encoded_bytes());
    let name = BSTR::from(format!("EBOOK Release Alerts {:x}", id)[..33].to_owned());
    let exe = env::current_exe().map_err(|_| "找不到 EBOOK")?;
    let command = exe.to_str().ok_or("应用路径无法识别")?;
    let root = scheduler()
        .and_then(|service| unsafe { service.GetFolder(&BSTR::from("\\")) })
        .map_err(|_| "无法访问 Windows 任务计划程序")?;
    let task = owned_task(&root, &name, command)?;
    match enable {
        None => task.map_or(Ok(false), |t| {
            unsafe { t.Enabled() }.map(|v| v.as_bool()).map_err(|_| "无法读取新版提醒任务".into())
        }),
        Some(false) => disable(&flag, || {
            if task.is_some() {
                unsafe { root.DeleteTask(&name, 0) }.map_err(|_| "无法移除新版提醒任务")?;
            }
            Ok(())
        }),
        Some(true) => {
            if notifier().and_then(|n| n.Setting()).ok() != Some(NotificationSetting::Enabled) {
                return Err("请在 Windows 设置中允许 EBOOK 发送通知".into());
            }
            let empty = VARIANT::default();
            fs::create_dir_all(&dir).map_err(|_| "无法创建通知偏好目录")?;
            let mode = if task.is_some() { TASK_UPDATE } else { TASK_CREATE };
            unsafe {
                root.RegisterTask(&name, &BSTR::from(xml(command)), mode.0,
                    &empty, &empty, TASK_LOGON_INTERACTIVE_TOKEN, &empty)
            }.map_err(|_| "Windows 未允许设置新版提醒任务")?;
            if !flag.is_file() && fs::write(flag, b"1").is_err() {
                if task.is_none() && matches!(owned_task(&root, &name, command), Ok(Some(_))) {
                    let _ = unsafe { root.DeleteTask(&name, 0) };
                }
                return Err("无法保存通知偏好".into());
            }
            Ok(true)
        }
    }
}

#[tauri::command]
pub(crate) async fn release_alerts(webview: tauri::Webview, request: tauri::ipc::Request<'_>,
                                   enable: Option<bool>) -> Result<bool, String> {
    super::update::require_main(&webview, &request)?;
    tauri::async_runtime::spawn_blocking(move || configure(enable)).await.map_err(|_| "设置通知失败")?
}

fn needs_alert(current: &str, seen: &str, latest: &str) -> bool {
    let Ok(version) = Version::parse(latest) else { return false; };
    version.pre.is_empty() && version.build.is_empty()
        && Version::parse(current).is_ok_and(|v| version > v)
        && Version::parse(seen).map_or(true, |v| version > v)
}

fn check() -> Result<(), String> {
    let dir = dir()?;
    let enabled = dir.join("enabled");
    if !enabled.is_file() { return Ok(()); }
    let (version, _) = tauri::async_runtime::block_on(super::update::latest_windows())?;
    let seen = dir.join("notified");
    let last = fs::read_to_string(&seen).unwrap_or_default();
    if !enabled.is_file() || !needs_alert(env!("CARGO_PKG_VERSION"), &last, &version) { return Ok(()); }
    let _apt = init()?;
    show(&version).map_err(|e| e.to_string())?;
    fs::write(seen, version).map_err(|_| "无法保存提醒版本".into())
}

fn show(version: &str) -> windows::core::Result<()> {
    let notifier = notifier()?;
    if notifier.Setting()? != NotificationSetting::Enabled { return Err(windows::core::Error::empty()); }
    let doc = XmlDocument::new()?;
    doc.LoadXml(&HSTRING::from(format!(r#"<toast><visual><binding template="ToastGeneric"><text>EBOOK {version} 可更新</text><text>打开 EBOOK，查看更新内容并安装新版。</text></binding></visual></toast>"#)))?;
    let toast = ToastNotification::CreateToastNotification(&doc)?;
    toast.SetTag(&HSTRING::from("ebook-update"))?;
    notifier.Show(&toast)
}

// These flags never start the normal GUI or run the frozen-instance guard.
pub(crate) fn handle_args() -> bool {
    match env::args_os().nth(1).and_then(|s| s.into_string().ok()).as_deref() {
        Some(CHECK) => { let _ = check(); true }
        Some(REMOVE) => { let _ = configure(Some(false)); true }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn suppress_old_duplicate_and_preview() {
        for v in ["0.4.4", "0.4.6", "0.4.7-beta", "0.4.8+meta", "<x>"] {
            assert!(!needs_alert("0.4.5", "0.4.6", v));
        }
        assert!(needs_alert("0.4.5", "0.4.6", "0.4.10"));
        assert!(needs_alert("0.4.5", "", "0.4.6"));
    }
    #[test]
    fn validate_only_never_registers() {
        let _apt = init().unwrap();
        let service = scheduler().unwrap();
        let command = r"C:\程序 & 阅读\EBOOK.exe";
        let plan = xml(command);
        assert!(plan.contains("程序 &amp; 阅读"));
        assert!(!plan.contains("HighestAvailable"));
        // NewTask only supplies an in-memory definition. No task folder or
        // registration API is involved, even for the positive case.
        let matches = |text: &str| {
            let definition = unsafe { service.NewTask(0) }.unwrap();
            unsafe { definition.SetXmlText(&BSTR::from(text)) }.unwrap();
            belongs_to_app(&definition, command).unwrap()
        };
        assert!(matches(&plan));
        assert!(!matches(&xml(r"C:\Elsewhere\EBOOK.exe")));
        assert!(!matches(&plan.replace(DESCRIPTION, "Other")));
        assert!(!matches(&plan.replace(CHECK, "--check-release-alerts extra")));
        assert!(!matches(&plan.replace("</Actions>", "<Exec><Command>other.exe</Command></Exec></Actions>")));
    }

    #[test]
    fn failed_removal_keeps_preference_and_allows_retry() {
        let dir = tempfile::tempdir().unwrap();
        let flag = dir.path().join("enabled");
        fs::write(&flag, b"1").unwrap();
        assert!(disable(&flag, || Err("模拟拒绝访问".into())).is_err());
        assert_eq!(fs::read(&flag).unwrap(), b"1");
        assert!(!disable(&flag, || Ok(())).unwrap());
        assert!(!flag.exists());
        assert!(!disable(&flag, || Ok(())).unwrap());
    }
}

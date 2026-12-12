//! Windows 交互式更新。页面只提供候选字节和版本，不能指定路径、命令或可信摘要。
use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::{self, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{ipc::{InvokeBody, Request}, Manager};
use tauri_plugin_http::reqwest::{redirect::Policy, Client, StatusCode};
use url::Url;
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
};

const MANIFEST: &str = "https://raw.githubusercontent.com/shihshdh/ebook/main/latest.json";
const RELEASE: &str = "https://api.github.com/repos/shihshdh/ebook/releases/latest";
const MAX_METADATA: usize = 512 * 1024;
const MIN_SIZE: usize = 1024 * 1024;
const MAX_SIZE: usize = 128 * MIN_SIZE;
const INVALID_RELEASE: &str = "官方更新信息无效，请稍后重试";
const BAD_FILE: &str = "安装包未通过官方校验，请重新下载";
const OFFLINE: &str = "无法连接 GitHub 核实官方版本，请检查网络后重试";
type Official = Result<(Version, String), String>;

#[derive(Deserialize)]
struct Manifest {
    version: String,
    windows: WindowsPackage,
}

#[derive(Deserialize)]
struct WindowsPackage {
    file: String,
    sha256: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    state: String,
    digest: Option<String>,
}

fn stable(version: &str) -> Result<Version, String> {
    Version::parse(version)
        .ok()
        .filter(|v| v.pre.is_empty() && v.build.is_empty())
        .ok_or_else(|| "仅支持正式版本号".into())
}

fn filename(version: &Version) -> String {
    format!("EBOOK_{version}_x64-setup.exe")
}

fn parse_metadata(bytes: &[u8], api: bool) -> Official {
    let (version, digest) = if api {
        let r: Release = serde_json::from_slice(bytes).map_err(|_| INVALID_RELEASE)?;
        if r.draft || r.prerelease {
            return Err(INVALID_RELEASE.into());
        }
        let version = stable(r.tag_name.strip_prefix('v').ok_or(INVALID_RELEASE)?)?;
        let expected = filename(&version);
        let digest = r.assets.iter().find(|a| a.name == expected && a.state == "uploaded")
            .and_then(|a| a.digest.as_deref())
            .and_then(|d| d.strip_prefix("sha256:")).ok_or(INVALID_RELEASE)?;
        (version, digest.to_owned())
    } else {
        let m: Manifest = serde_json::from_slice(bytes).map_err(|_| INVALID_RELEASE)?;
        let version = stable(&m.version)?;
        if m.windows.file != filename(&version) {
            return Err(INVALID_RELEASE.into());
        }
        (version, m.windows.sha256)
    };
    if digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(INVALID_RELEASE.into());
    }
    Ok((version, digest.to_ascii_lowercase()))
}

async fn fetch(client: Client, url: &'static str) -> Official {
    let mut response = client.get(url).send().await.map_err(|_| OFFLINE)?;
    if response.status() != StatusCode::OK {
        return Err(OFFLINE.into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| OFFLINE)? {
        if chunk.len() > MAX_METADATA - body.len() {
            return Err(INVALID_RELEASE.into());
        }
        body.extend_from_slice(&chunk);
    }
    parse_metadata(&body, url == RELEASE)
}

// 发版过程中，GitHub 的清单与 Release 可能在不同时间刷新。同版摘要冲突则拒绝安装。
fn newest(manifest: Official, release: Official) -> Official {
    match (manifest, release) {
        (Ok(a), Ok(b)) if a.0 == b.0 && a.1 != b.1 => Err("官方安装包校验信息不一致，请稍后重试".into()),
        (Ok(a), Ok(b)) => Ok(if a.0 >= b.0 { a } else { b }),
        (Ok(a), _) | (_, Ok(a)) => Ok(a),
        (Err(e), Err(_)) => Err(e),
    }
}

// 固定两个 HTTPS 端点，不沿用页面的下载代理、重定向或自定义证书配置。
pub(crate) async fn latest_windows() -> Result<(String, String), String> {
    let client = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(Policy::none())
        .user_agent("EBOOK-Windows-Update")
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build().map_err(|_| OFFLINE)?;
    let api = tauri::async_runtime::spawn(fetch(client.clone(), RELEASE));
    let manifest = fetch(client, MANIFEST).await;
    let (version, hash) = newest(manifest, api.await.map_err(|_| OFFLINE)?)?;
    Ok((version.to_string(), hash))
}

fn local_main(label: &str, page: &Url, origin: Option<&str>) -> bool {
    label == "main"
        && matches!(origin, Some("http://tauri.localhost" | "https://tauri.localhost"))
        && origin == Some(page.origin().ascii_serialization().as_str())
        && page.username().is_empty() && page.password().is_none()
        && matches!(page.path(), "/" | "/index.html")
}

pub(crate) fn require_main(webview: &tauri::Webview, request: &Request<'_>) -> Result<(), String> {
    let page = webview.url().map_err(|_| "无法确认当前页面")?;
    let origin = request.headers().get("origin").and_then(|v| v.to_str().ok());
    if !local_main(webview.label(), &page, origin) {
        return Err("请在 EBOOK 主窗口中操作".into());
    }
    Ok(())
}

fn candidate(current: &Version, raw: &str, bytes: &[u8]) -> Result<Version, String> {
    let version = stable(raw)?;
    if &version <= current {
        return Err("只能安装高于当前版本的更新".into());
    }
    if !(MIN_SIZE..=MAX_SIZE).contains(&bytes.len()) || !bytes.starts_with(b"MZ") {
        return Err("Windows 安装包大小或格式异常".into());
    }
    // 发行包是 NSIS 自解压文件，启动桩可能为 32 位，不能据此拒绝 x64 应用。
    let pe = u32::from_le_bytes(bytes[60..64].try_into().unwrap()) as usize;
    if pe < 64 || !bytes.get(pe..).is_some_and(|s| s.starts_with(b"PE\0\0"))
        || !bytes.chunks(512).any(|block| block.get(4..20) == Some(b"\xef\xbe\xad\xdeNullsoftInst"))
    {
        return Err("无法识别 EBOOK 的 Windows 安装程序".into());
    }
    Ok(version)
}

// 打开目录/文件本身，拒绝重解析点；不共享删除权限，防止校验后重命名掉包。
fn lock_path(path: &Path, dir: bool) -> io::Result<File> {
    let file = OpenOptions::new().read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | if dir { FILE_FLAG_BACKUP_SEMANTICS } else { 0 })
        .open(path)?;
    let meta = file.metadata()?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 || meta.is_dir() != dir {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(file)
}

fn write_checked(path: &Path, bytes: &[u8], expected: &str) -> Result<File, String> {
    if format!("{:x}", Sha256::digest(bytes)) != expected {
        return Err(BAD_FILE.into());
    }
    let error = "无法写入安装包，请检查磁盘空间或目录权限";
    {
        let mut file = OpenOptions::new().write(true).create_new(true).share_mode(0)
            .open(path).map_err(|_| error)?;
        file.write_all(bytes).and_then(|_| file.sync_all()).map_err(|_| error)?;
    }
    // 在只读锁下重新读取落盘内容，锁一直持有至 Windows 创建进程。
    let mut file = lock_path(path, false).map_err(|_| BAD_FILE)?;
    if file.metadata().map_err(|_| BAD_FILE)?.len() != bytes.len() as u64 {
        return Err(BAD_FILE.into());
    }
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash).map_err(|_| BAD_FILE)?;
    if format!("{:x}", hash.finalize()) != expected {
        return Err(BAD_FILE.into());
    }
    Ok(file)
}

static RUNNING: AtomicBool = AtomicBool::new(false);

struct UpdateGuard;
impl Drop for UpdateGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::Release);
    }
}

fn launch(cache: &Path, version: Version, bytes: Vec<u8>, digest: String, guard: UpdateGuard) -> Result<(), String> {
    let error = "无法创建本地更新目录";
    std::fs::create_dir_all(cache).map_err(|_| error)?;
    let _cache = lock_path(cache, true).map_err(|_| error)?;
    let dir = tempfile::Builder::new().prefix("update-").rand_bytes(16).tempdir_in(cache).map_err(|_| error)?;
    let _directory = lock_path(dir.path(), true).map_err(|_| error)?;
    let path = dir.path().join(filename(&version));
    let _installer = write_checked(&path, &bytes, &digest)?;
    // /UPDATE 仅指定覆盖更新，保留 NSIS 向导和“是否关闭运行中的 EBOOK”确认。
    let mut child = Command::new(&path).current_dir(dir.path()).arg("/UPDATE")
        .spawn().map_err(|_| "Windows 未能启动安装向导，请检查系统提示后重试")?;
    // 用户取消向导时回收临时包，并允许在当前进程内再次尝试。
    std::thread::spawn(move || {
        let _guard = guard;
        let _ = child.wait();
        drop(dir);
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn install_update(webview: tauri::Webview, request: Request<'_>) -> Result<(), String> {
    require_main(&webview, &request)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("未收到 Windows 安装包".into());
    };
    let raw = request.headers().get("x-version").and_then(|v| v.to_str().ok()).unwrap_or("");
    let version = candidate(&webview.package_info().version, raw, bytes)?;
    if RUNNING.swap(true, Ordering::AcqRel) {
        return Err("更新正在进行，请查看已打开的安装向导".into());
    }
    let guard = UpdateGuard;
    let (official, digest) = latest_windows().await?;
    if official != version.to_string() {
        return Err("官方版本已经变化，请重新检查更新".into());
    }
    let cache = webview.path().app_cache_dir().map_err(|_| "无法访问本地更新目录")?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || launch(&cache, version, bytes, digest, guard))
        .await.map_err(|_| "安装包处理失败，请重试")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_packaged_main_page_is_trusted() {
        let url = Url::parse("http://tauri.localhost/index.html#/plugins").unwrap();
        let origin = Some("http://tauri.localhost");
        assert!(local_main("main", &url, origin));
        assert!(!local_main("web-1", &url, origin));
        assert!(!local_main("main", &url, None));
        assert!(!local_main("main", &url, Some("https://tauri.localhost")));
        for bad in ["http://localhost:5181/", "http://tauri.localhost/other.html",
            "https://tauri.localhost.fake/", "data:text/html,ebook", "http://tauri.localhost:1234/"] {
            let other = Url::parse(bad).unwrap();
            assert!(!local_main("main", &other, Some(&other.origin().ascii_serialization())));
        }
    }

    #[test]
    fn accepts_only_new_stable_nsis_packages() {
        let mut bytes = vec![0; MIN_SIZE];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60] = 128;
        bytes[128..132].copy_from_slice(b"PE\0\0");
        bytes[516..532].copy_from_slice(b"\xef\xbe\xad\xdeNullsoftInst");
        let current = Version::new(0, 4, 9);
        let valid = |v, b: &[u8]| candidate(&current, v, b).is_ok();
        assert!(valid("0.4.10", &bytes));
        for v in ["0.4.9", "0.4.8", "../1.0.0", "1.0.0-beta", "1.0.0+foo", "01.00.10", "v1.0.0"] {
            assert!(!valid(v, &bytes));
        }
        assert!(!valid("0.4.10", &bytes[..MIN_SIZE - 1]));
        for offset in [0, 63, 128, 517] {
            bytes[offset] ^= 255;
            assert!(!valid("0.4.10", &bytes));
            bytes[offset] ^= 255;
        }
    }

    #[test]
    fn ties_manifest_and_release_to_the_exact_filename_and_digest() {
        let filename = "EBOOK_1.2.3_x64-setup.exe";
        let hash = "ab".repeat(32);
        let manifest = |name: &str, sha: &str| {
            let data = json!({"version":"1.2.3","windows":{"file":name,"sha256":sha}});
            parse_metadata(data.to_string().as_bytes(), false)
        };
        let valid = manifest(filename, &hash).unwrap();
        assert_eq!(valid.1, hash);
        assert!(manifest("../EBOOK_1.2.3_x64-setup.exe", &hash).is_err());
        assert!(manifest("EBOOK_1.2.4_x64-setup.exe", &hash).is_err());
        assert!(manifest(filename, &hash[1..]).is_err());
        assert!(manifest(filename, &"zz".repeat(32)).is_err());
        let mut api = json!({
            "tag_name":"v1.2.3","draft":false,"prerelease":false,
            "assets":[{"name":filename,"state":"uploaded","digest":format!("sha256:{hash}")}]
        });
        let release = |data: &serde_json::Value| parse_metadata(data.to_string().as_bytes(), true);
        assert_eq!(release(&api).unwrap(), valid);
        for key in ["draft", "prerelease"] {
            api[key] = json!(true);
            assert!(release(&api).is_err());
            api[key] = json!(false);
        }
        api["assets"][0]["digest"] = json!(null);
        assert!(release(&api).is_err());
    }

    #[test]
    fn newer_valid_official_source_wins_but_conflicting_digests_fail() {
        let older = || Ok((Version::new(0, 4, 9), "a".repeat(64)));
        let newer = || Ok((Version::new(0, 4, 10), "b".repeat(64)));
        let offline = || Err(OFFLINE.to_string());
        assert_eq!(newest(older(), newer()), newer());
        assert_eq!(newest(newer(), older()), newer());
        assert_eq!(newest(offline(), newer()), newer());
        assert_eq!(newest(newer(), offline()), newer());
        assert!(newest(offline(), offline()).is_err());
        assert!(newest(older(), Ok((Version::new(0, 4, 9), "b".repeat(64)))).is_err());
    }

    #[test]
    fn verified_package_cannot_be_overwritten_or_swapped_before_spawn() {
        let cache = tempfile::tempdir_in(Path::new(env!("CARGO_MANIFEST_DIR")).join("target")).unwrap();
        let _root = lock_path(cache.path(), true).unwrap();
        let dir = tempfile::tempdir_in(cache.path()).unwrap();
        let _dir = lock_path(dir.path(), true).unwrap();
        let path = dir.path().join("fixture.bin");
        let bytes = b"fixture";
        let hash = format!("{:x}", Sha256::digest(bytes));
        assert!(write_checked(&path, b"altered", &hash).is_err());
        assert!(!path.exists());
        let lock = write_checked(&path, bytes, &hash).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert!(std::fs::write(&path, b"altered").is_err());
        assert!(std::fs::rename(&path, dir.path().join("moved.bin")).is_err());
        assert!(std::fs::rename(dir.path(), cache.path().join("moved")).is_err());
        drop(lock);
        assert!(write_checked(&path, bytes, &hash).is_err());
    }
}

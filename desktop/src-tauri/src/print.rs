// Друк на принтері Windows без вікна браузера: двобічний режим (довгий чи короткий край), копії, папір, чорно-білий.
// Сторінка index.html сама розкладає аркуш (поля, відступ для зшивання, кілька сторінок) і надсилає готове зображення
// всього аркуша; тут воно лягає на папір один до одного. Без Tauri: перевіряє `rustc --test src/print.rs` (desktop.yml).
use std::ffi::c_void;
use std::ptr::{null, null_mut};

type H = *mut c_void;

#[repr(C)]
struct DocInfo {
    cb: i32,
    name: *const u16,
    output: *const u16,
    datatype: *const u16,
    kind: u32,
}
#[repr(C)]
struct PrinterInfo4 {
    name: *const u16,
    server: *const u16,
    attributes: u32,
}
#[repr(C)]
struct BitmapInfo {
    size: u32,
    width: i32,
    height: i32,
    planes: u16,
    bits: u16,
    compression: u32,
    image: u32,
    xppm: i32,
    yppm: i32,
    used: u32,
    important: u32,
    colors: [u32; 1],
}

#[link(name = "winspool")]
extern "system" {
    fn EnumPrintersW(flags: u32, name: *const u16, level: u32, buf: *mut u8, cb: u32, need: *mut u32, n: *mut u32) -> i32;
    fn GetDefaultPrinterW(buf: *mut u16, n: *mut u32) -> i32;
    fn OpenPrinterW(name: *const u16, h: *mut H, def: *const c_void) -> i32;
    fn ClosePrinter(h: H) -> i32;
    fn DocumentPropertiesW(wnd: H, h: H, name: *const u16, out: *mut u8, inp: *const u8, mode: u32) -> i32;
    fn DeviceCapabilitiesW(name: *const u16, port: *const u16, cap: u16, out: *mut u16, dm: *const u8) -> i32;
}
#[link(name = "gdi32")]
extern "system" {
    fn CreateDCW(driver: *const u16, name: *const u16, port: *const u16, dm: *const u8) -> H;
    fn DeleteDC(dc: H) -> i32;
    fn GetDeviceCaps(dc: H, i: i32) -> i32;
    fn StartDocW(dc: H, di: *const DocInfo) -> i32;
    fn EndDoc(dc: H) -> i32;
    fn AbortDoc(dc: H) -> i32;
    fn StartPage(dc: H) -> i32;
    fn EndPage(dc: H) -> i32;
    fn SetStretchBltMode(dc: H, mode: i32) -> i32;
    #[allow(clippy::too_many_arguments)]
    fn StretchDIBits(dc: H, xd: i32, yd: i32, wd: i32, hd: i32, xs: i32, ys: i32, ws: i32, hs: i32, bits: *const u8, bi: *const BitmapInfo, usage: u32, rop: u32) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// Рядок Windows за вказівником (закінчується нулем).
unsafe fn text(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let n = (0..).take_while(|&i| *p.add(i) != 0).count();
    String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
}

fn failed(what: &str) -> String {
    format!("{what}: {}", std::io::Error::last_os_error())
}

/// Назви принтерів, як у Windows (локальні й підключені мережеві), і принтер за замовчуванням.
pub fn list() -> (Vec<String>, Option<String>) {
    const LOCAL_AND_CONNECTED: u32 = 2 | 4;
    let mut names = Vec::new();
    unsafe {
        let (mut need, mut n) = (0u32, 0u32);
        EnumPrintersW(LOCAL_AND_CONNECTED, null(), 4, null_mut(), 0, &mut need, &mut n);
        let mut buf = vec![0u64; need as usize / 8 + 1];
        if need > 0 && EnumPrintersW(LOCAL_AND_CONNECTED, null(), 4, buf.as_mut_ptr().cast(), need, &mut need, &mut n) != 0 {
            let p = buf.as_ptr().cast::<PrinterInfo4>();
            names.extend((0..n as usize).map(|i| text((*p.add(i)).name)));
        }
        names.sort_by_key(|s| s.to_lowercase());
        let mut len = 0u32;
        GetDefaultPrinterW(null_mut(), &mut len);
        let mut d = vec![0u16; len as usize + 1];
        let def = (len > 0 && GetDefaultPrinterW(d.as_mut_ptr(), &mut len) != 0).then(|| text(d.as_ptr()));
        (names, def)
    }
}

/// Що вибрано у вікні друку. paper — код паперу Windows (9 — A4), 0 — як у принтері.
/// duplex: 1 — з одного боку, 2 — довгий край, 3 — короткий край; 0 — як у принтері.
#[derive(Clone, Copy, Default)]
pub struct Setup {
    pub paper: i16,
    pub landscape: bool,
    pub duplex: i16,
    pub copies: i16,
    pub gray: bool,
}

/// Аркуш і можливості принтера; розміри в міліметрах, поля: ліве, верхнє, праве, нижнє.
pub struct Caps {
    pub duplex: bool,
    pub color: bool,
    pub copies: i32,
    pub width: f64,
    pub height: f64,
    pub margins: [f64; 4],
}

// зміщення полів у DEVMODEW (wingdi.h)
const FIELDS: usize = 72;
const ORIENTATION: usize = 76;
const PAPER: usize = 78;
const COPIES: usize = 86;
const COLOR: usize = 92;
const DUPLEX: usize = 94;
const COLLATE: usize = 100;

/// Налаштування принтера: за замовчуванням від користувача, поверх них — вибране у вікні. Драйвер сам перевіряє їх.
struct DevMode(Vec<u64>);

impl DevMode {
    fn ptr(&self) -> *const u8 {
        self.0.as_ptr().cast()
    }
    fn get(&self, at: usize) -> i16 {
        unsafe { self.ptr().add(at).cast::<i16>().read() }
    }
    fn set(&mut self, at: usize, v: i16, flag: u32) {
        unsafe {
            let p = self.0.as_mut_ptr().cast::<u8>();
            p.add(at).cast::<i16>().write(v);
            let f = p.add(FIELDS).cast::<u32>();
            f.write(f.read() | flag);
        }
    }
    fn new(name: &str, s: &Setup) -> Result<DevMode, String> {
        let w = wide(name);
        unsafe {
            let mut h: H = null_mut();
            if OpenPrinterW(w.as_ptr(), &mut h, null()) == 0 {
                return Err(failed("принтер недоступний"));
            }
            let size = DocumentPropertiesW(null_mut(), h, w.as_ptr(), null_mut(), null(), 0);
            if size <= 0 {
                ClosePrinter(h);
                return Err("принтер не відповідає".into());
            }
            let mut dm = DevMode(vec![0u64; size as usize / 8 + 1]);
            let mut ok = DocumentPropertiesW(null_mut(), h, w.as_ptr(), dm.0.as_mut_ptr().cast(), null(), 2) > 0;
            if ok {
                dm.set(ORIENTATION, if s.landscape { 2 } else { 1 }, 1);
                if s.paper > 0 {
                    dm.set(PAPER, s.paper, 2);
                    // довжина, ширина й назва формату переважили б код паперу
                    let f = dm.0.as_mut_ptr().cast::<u8>().add(FIELDS).cast::<u32>();
                    f.write(f.read() & !(4 | 8 | 0x10000));
                }
                if s.duplex > 0 {
                    dm.set(DUPLEX, s.duplex, 0x1000);
                }
                dm.set(COPIES, s.copies.max(1), 0x100);
                dm.set(COLLATE, 1, 0x8000);
                if s.gray {
                    dm.set(COLOR, 1, 0x800);
                }
                let mut out = DevMode(vec![0u64; dm.0.len()]);
                ok = DocumentPropertiesW(null_mut(), h, w.as_ptr(), out.0.as_mut_ptr().cast(), dm.ptr(), 2 | 8) > 0;
                dm = out;
            }
            ClosePrinter(h);
            if ok { Ok(dm) } else { Err(failed("принтер не прийняв налаштування")) }
        }
    }
}

fn open_dc(name: &str, dm: &DevMode) -> Result<H, String> {
    let (driver, w) = (wide("WINSPOOL"), wide(name));
    let dc = unsafe { CreateDCW(driver.as_ptr(), w.as_ptr(), null(), dm.ptr()) };
    if dc.is_null() { Err(failed("принтер недоступний")) } else { Ok(dc) }
}

/// Папір у точках принтера: друкована область, увесь аркуш і зсув друкованої області.
struct Sheet {
    area: [i32; 2],
    full: [i32; 2],
    offset: [i32; 2],
    dpi: [i32; 2],
}

fn sheet(dc: H) -> Sheet {
    let g = |i| unsafe { GetDeviceCaps(dc, i) };
    Sheet { area: [g(8), g(10)], full: [g(110), g(111)], offset: [g(112), g(113)], dpi: [g(88).max(1), g(90).max(1)] }
}

pub fn caps(name: &str, s: &Setup) -> Result<Caps, String> {
    let dm = DevMode::new(name, s)?;
    let dc = open_dc(name, &dm)?;
    let p = sheet(dc);
    unsafe { DeleteDC(dc) };
    let w = wide(name);
    let cap = |c| unsafe { DeviceCapabilitiesW(w.as_ptr(), null(), c, null_mut(), null()) };
    let mm = |v: i32, axis: usize| f64::from(v) * 25.4 / f64::from(p.dpi[axis]);
    Ok(Caps {
        duplex: cap(7) == 1,
        color: cap(32) == 1,
        // якщо драйвер не розбирає копії за комплектами, сторінка надсилає кожну копію окремо
        copies: if cap(22) == 1 { cap(18).max(1) } else { 1 },
        width: mm(p.full[0], 0),
        height: mm(p.full[1], 1),
        margins: [
            mm(p.offset[0], 0),
            mm(p.offset[1], 1),
            mm((p.full[0] - p.offset[0] - p.area[0]).max(0), 0),
            mm((p.full[1] - p.offset[1] - p.area[1]).max(0), 1),
        ],
    })
}

/// Документ, що зараз надсилається на принтер. Якщо його кинути незавершеним, друк скасовується.
pub struct Job {
    dc: isize,
    done: bool,
}

impl Job {
    /// output — шлях до файлу для «Microsoft Print to PDF» (потрібен лише тестам).
    pub fn start(name: &str, title: &str, s: &Setup, output: Option<&str>) -> Result<Job, String> {
        let dm = DevMode::new(name, s)?;
        // краще не друкувати, ніж мовчки надрукувати не тим краєм
        if s.duplex > 1 && dm.get(DUPLEX) != s.duplex {
            return Err("принтер не прийняв двобічний друк".into());
        }
        let dc = open_dc(name, &dm)?;
        let (t, o) = (wide(title), output.map(wide));
        let di = DocInfo {
            cb: std::mem::size_of::<DocInfo>() as i32,
            name: t.as_ptr(),
            output: o.as_ref().map_or(null(), |v| v.as_ptr()),
            datatype: null(),
            kind: 0,
        };
        if unsafe { StartDocW(dc, &di) } <= 0 {
            let e = failed("друк не почався");
            unsafe { DeleteDC(dc) };
            return Err(e);
        }
        Ok(Job { dc: dc as isize, done: false })
    }

    /// Один бік аркуша: зображення RGBA всього аркуша, разом із полями.
    pub fn page(&mut self, w: usize, h: usize, rgba: &[u8]) -> Result<(), String> {
        if w == 0 || h == 0 || w > 30000 || h > 30000 || rgba.len() != w * h * 4 {
            return Err("неправильне зображення сторінки".into());
        }
        let stride = (w * 3 + 3) & !3;
        let mut bgr = vec![255u8; stride * h];
        for (y, row) in rgba.chunks_exact(w * 4).enumerate() {
            let at = (h - 1 - y) * stride; // рядки знизу вгору: такий порядок розуміють усі драйвери
            for (o, i) in bgr[at..at + w * 3].chunks_exact_mut(3).zip(row.chunks_exact(4)) {
                o.copy_from_slice(&[i[2], i[1], i[0]]);
            }
        }
        let bi = BitmapInfo {
            size: 40,
            width: w as i32,
            height: h as i32,
            planes: 1,
            bits: 24,
            compression: 0,
            image: bgr.len() as u32,
            xppm: 0,
            yppm: 0,
            used: 0,
            important: 0,
            colors: [0],
        };
        let dc = self.dc as H;
        let p = sheet(dc);
        unsafe {
            if StartPage(dc) <= 0 {
                return Err(failed("принтер не прийняв сторінку"));
            }
            SetStretchBltMode(dc, 4);
            let r = StretchDIBits(dc, -p.offset[0], -p.offset[1], p.full[0], p.full[1], 0, 0, w as i32, h as i32, bgr.as_ptr(), &bi, 0, 0x00CC_0020);
            if EndPage(dc) <= 0 || r <= 0 {
                return Err(failed("принтер не прийняв сторінку"));
            }
        }
        Ok(())
    }

    pub fn finish(mut self) -> Result<(), String> {
        self.done = true;
        if unsafe { EndDoc(self.dc as H) } <= 0 { Err(failed("друк не завершився")) } else { Ok(()) }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            if !self.done {
                AbortDoc(self.dc as H);
            }
            DeleteDC(self.dc as H);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sheet_reaches_the_printer() {
        let (names, _) = list();
        println!("printers: {names:?}");
        let Some(name) = names.iter().find(|n| *n == "Microsoft Print to PDF") else {
            println!("no «Microsoft Print to PDF» here: printing itself is not checked");
            return;
        };
        let s = Setup { paper: 9, landscape: true, copies: 1, ..Default::default() };
        let c = caps(name, &s).unwrap();
        assert!((c.width - 297.0).abs() < 1.5 && (c.height - 210.0).abs() < 1.5, "{} x {}", c.width, c.height);
        assert!(!c.duplex);
        assert!(Job::start(name, "x", &Setup { duplex: 3, ..s }, None).is_err(), "no two-sided printing, so no job");

        let f = std::env::temp_dir().join(format!("pdfed-print-{}.pdf", std::process::id()));
        let mut j = Job::start(name, "Договір", &s, f.to_str()).unwrap();
        let (w, h) = (297, 210);
        for _ in 0..2 {
            j.page(w, h, &vec![120u8; w * h * 4]).unwrap();
        }
        assert!(j.page(w, h, &[0; 8]).is_err());
        j.finish().unwrap();
        let ok = (0..60).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(500));
            std::fs::read(&f).is_ok_and(|b| b.starts_with(b"%PDF") && b.len() > 500)
        });
        let _ = std::fs::remove_file(&f);
        assert!(ok, "the PDF was not made");
    }

    #[test]
    fn an_unknown_printer_is_an_error() {
        assert!(caps("немає такого принтера", &Setup::default()).is_err());
    }
}

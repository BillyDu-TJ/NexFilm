export const languages = {
  zh: '简体中文',
  en: 'English',
};

export const defaultLang = 'zh';

export const ui = {
  zh: {
    'nav.home': '首页',
    'nav.gallery': '效果画廊',
    'nav.features': '功能详解',
    'nav.docs': '使用文档',
    'nav.download': '下载',
    'nav.changelog': '更新日志',
    'nav.faq': '常见问题',
    'nav.feedback': '反馈交流',
    'nav.about': '关于',
    'nav.contact': '联系我们',

    'hero.badge': 'NexFilm Engine v1.3.0 稳定版已发布',
    'hero.title_pre': '科学级',
    'hero.title_highlight': '胶片密度域反转',
    'hero.title_post': '工作台',
    'hero.subtitle': '专为翻拍与扫描负片、正片打造。基于物理光学密度模型，支持 1×N 长条自动拆帧、相纸分叉 3D LUT、非破坏性手动除尘与整卷一致性校准，全程本地离线运行。',
    'hero.download_btn': '立即下载',
    'hero.docs_btn': '查看功能文档',
    'hero.github_btn': 'GitHub 仓库',

    'features.title': '核心特性与技术优势',
    'features.subtitle': '抛弃黑盒 LUT 猜解，基于光学密度物理定律构建的负片与正片显影管线',
    'features.density_title': '统一光学密度与正片链路',
    'features.density_desc': '支持负片 / 正片 / 黑白三态切换与导入自动极性识别，按通道扣除片基并统一解析相机 RAW、灰度/彩色 TIFF、FFF 与 LinearRaw DNG。',
    'features.calibration_title': '整卷标定与长条自动拆帧',
    'features.calibration_desc': '按整卷最亮画面标定共享白点消除跳色；内置 1×N 长条拆帧工作台与虚拟子帧，独立保存调整而不改动原始扫描文件。',
    'features.develop_title': '实时 WebGL 暗房与手动除尘',
    'features.develop_desc': '集成暗房印片光、四通道曲线、23 款分组 33³ 相纸/风格 LUT 与源线性域 Heal / Clone 手动除尘，实时 60FPS 精修。',
    'features.privacy_title': '100% 本地离线与隐私保护',
    'features.privacy_desc': '原生 Rust + Tauri + SQLite 构建。不上传任何原片，不依赖云端 API，零数据收集，随时随地专注胶片创作。',

    'gallery.title': '真实样片反转效果',
    'gallery.subtitle': '实拍负片经 NexFilm 科学密度反相输出的真实正片成片画廊',

    'download.latest': '最新版本',
    'download.desc': '支持 Windows 10/11 与 macOS，全平台免配置开箱即用。',
    'download.win': 'Windows x64 安装包',
    'download.mac_arm': 'macOS Apple Silicon 芯片',
    'download.mac_intel': 'macOS Intel 处理器',
    'download.note': '安装包未进行商业代码签名，首次运行请参考下方安装指南放行。',

    'footer.copyright': 'NexFilm Engine · 采用 GNU General Public License v3.0 授权开源',
    'footer.author': '软件作者: Billy_Du · UI 设计: lonely-xmw',
    'footer.disclaimer': '本站纯静态运行，不跟踪用户隐私。',
  },
  en: {
    'nav.home': 'Home',
    'nav.gallery': 'Gallery',
    'nav.features': 'Features',
    'nav.docs': 'Docs',
    'nav.download': 'Download',
    'nav.changelog': 'Changelog',
    'nav.faq': 'FAQ',
    'nav.feedback': 'Feedback',
    'nav.about': 'About',
    'nav.contact': 'Contact Us',

    'hero.badge': 'NexFilm Engine v1.3.0 Released',
    'hero.title_pre': 'Scientific',
    'hero.title_highlight': 'Film Density Inversion',
    'hero.title_post': 'Engine',
    'hero.subtitle': 'Built for negative and positive film scans. Grounded in optical transmission density physics with 1×N strip auto-splitting, print-fork 3D LUTs, non-destructive dust repair, and roll-wide calibration — entirely offline.',
    'hero.download_btn': 'Download Now',
    'hero.docs_btn': 'Documentation',
    'hero.github_btn': 'GitHub Repo',

    'features.title': 'Engine Architecture & Core Features',
    'features.subtitle': 'Ditch arbitrary LUT guesswork. A transparent pipeline built on optical transmission physics for both negatives and positives.',
    'features.density_title': 'Unified Optical Density & Positive Path',
    'features.density_desc': 'Three-state Negative / Positive / B&W polarity with automatic positive detection on import, unifying camera RAW, grayscale/color TIFF, FFF, and LinearRaw DNG.',
    'features.calibration_title': 'Roll Calibration & Strip Auto-Splitting',
    'features.calibration_desc': 'Shared roll white points eliminate color hops across rolls; built-in 1×N strip split workbench creates virtual subframes without modifying source scans.',
    'features.develop_title': 'Real-Time WebGL Darkroom & Dust Repair',
    'features.develop_desc': 'Printer lights, 4-channel point curves, 23 grouped 33³ print/style LUTs, and source-linear Heal / Clone dust repair running smoothly at 60 FPS.',
    'features.privacy_title': '100% Local, Offline & Private',
    'features.privacy_desc': 'Built with Rust, Tauri, and SQLite. Your scans never touch any cloud server. Completely offline, zero tracking, total control.',

    'gallery.title': 'Film Inversion Gallery',
    'gallery.subtitle': 'Authentic film negatives inverted directly into positives with NexFilm.',

    'download.latest': 'Latest Release',
    'download.desc': 'Available for Windows 10/11 x64 and macOS (Apple Silicon & Intel).',
    'download.win': 'Download for Windows x64',
    'download.mac_arm': 'Download for macOS Apple Silicon',
    'download.mac_intel': 'Download for macOS Intel',
    'download.note': 'Binaries are not commercially code-signed yet. Please follow the instructions below on first launch.',

    'footer.copyright': 'NexFilm Engine · Open source under GNU GPL v3.0',
    'footer.author': 'Author: Billy_Du · UI Design: lonely-xmw',
    'footer.disclaimer': 'Static website with zero tracking cookies.',
  }
} as const;

export function useTranslations(lang: 'zh' | 'en') {
  return function t(key: keyof typeof ui['zh']) {
    return ui[lang][key] || ui['zh'][key];
  };
}

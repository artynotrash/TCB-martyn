// Мини-приложение Telegram: одна страница, Worker отдаёт её по адресу /app.
// Данные берёт из /api/* (см. handleApi в index.js); каждый запрос несёт initData,
// которую Telegram подписывает токеном бота, — так Worker знает, что открыл владелец.
//
// Вкладки: Стримеры (список, «Нарезать», «Топ») · Клипы (всё, что прислал бот, и редактор:
// обрезка ±1 с, формат 16:9 / 9:16, рамка, текст и стиль плашки, «Собрать») · Сейчас (ход задач).
// Язык интерфейса — RU / EN, он же язык сообщений бота.
//
// Внимание: это шаблонная строка JS. В коде страницы нельзя использовать обратные
// кавычки и последовательность «доллар + фигурная скобка».

export const APP_HTML = String.raw`<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<title>Clipper</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@500;700;900&family=TikTok+Sans:wght@500;700;900&display=swap" rel="stylesheet">
<style>
:root{--ink:#f2f2f5;--mute:#8b889a;--soft:#a9a4bb;--line:rgba(var(--fg),.06);--acc:#c4a6ff;
  --grad:linear-gradient(135deg,var(--a1) 0%,var(--a2) 50%,var(--a3) 100%);
  --glow:0 8px 22px rgba(var(--p),.38),inset 0 1px 0 rgba(var(--fg),.22);
  --card:linear-gradient(180deg,rgba(var(--fg),.06),rgba(var(--fg),.02));
  --cardb:1px solid rgba(var(--fg),.07);--cards:inset 0 1px 0 rgba(var(--fg),.05),0 10px 30px rgba(0,0,0,.28)}
/* темы: фиолетовая (по умолчанию), красная, синяя, чёрно-белая */
:root{--sh1:#24183b;--sh2:#16111f;--sh3:#100d16;--fg:255,255,255;--tabbg:rgba(11,10,15,.8);--pop:#17151d;--g1:#2d1a52;--g2:#18131f;--p:138,75,255;--q:169,116,255;--d:60,20,120;--a1:#a974ff;--a2:#8a4bff;--a3:#6d33e0;--a4:#b38cff;--t1:#2a1d45;--t2:#15101f;--t3:#2a2238;--bg:#0b0a0f;--on:#fff}
:root[data-theme=red]{--sh1:#2e1418;--sh2:#1a0f11;--sh3:#120b0c;--g1:#4a1820;--g2:#1c1012;--p:230,57,70;--q:255,107,107;--d:110,15,25;--a1:#ff6b6b;--a2:#e63946;--a3:#b5172a;--a4:#ff8f8f;--acc:#ffb3b3;--t1:#45161d;--t2:#1f0d10;--t3:#3a2226;--bg:#0f0a0b}
:root[data-theme=blue]{--sh1:#15213a;--sh2:#0f1420;--sh3:#0b0e15;--g1:#16294f;--g2:#10141f;--p:59,130,246;--q:96,165,250;--d:20,50,120;--a1:#60a5fa;--a2:#3b82f6;--a3:#1d4ed8;--a4:#93c5fd;--acc:#bfdbfe;--t1:#1a2a45;--t2:#0d1424;--t3:#222c3d;--bg:#090b10}
:root[data-theme=mono]{--sh1:#1e1e1e;--sh2:#141414;--sh3:#0c0c0c;--g1:#2a2a2a;--g2:#121212;--p:190,190,190;--q:230,230,230;--d:40,40,40;--a1:#ffffff;--a2:#e6e6e6;--a3:#bdbdbd;--a4:#f0f0f0;--acc:#ffffff;--t1:#262626;--t2:#121212;--t3:#262626;--bg:#000;--on:#0b0a0f}

/* светлая тема (день): тот же цвет, светлый фон */
:root[data-mode=light]{--sh1:#fff;--sh2:#faf9fc;--sh3:#f5f4f8;--fg:20,16,35;--ink:#15121c;--mute:#6f6a7d;--soft:#4f4a5e;--line:rgba(20,16,35,.08);--acc:var(--a3);
  --card:linear-gradient(180deg,#fff,#fbfbfd);--cardb:1px solid rgba(20,16,35,.08);--cards:0 1px 2px rgba(20,16,35,.05),0 8px 24px rgba(20,16,35,.06);
  --bg:#f3f2f7;--g1:#e6dbff;--g2:#f4f2fa;--t1:#ece4ff;--t2:#ebe7f3;--t3:#fff;--tabbg:rgba(255,255,255,.86);--pop:#fff}
:root[data-mode=light][data-theme=red]{--g1:#ffdfe2;--g2:#f8f2f3;--t1:#ffe5e8;--bg:#f7f2f3}
:root[data-mode=light][data-theme=blue]{--g1:#dbe8ff;--g2:#f1f4fa;--t1:#e2ecff;--bg:#f1f3f8}
:root[data-mode=light][data-theme=mono]{--a1:#3a3a3a;--a2:#1f1f1f;--a3:#000;--a4:#333;--p:30,30,30;--q:60,60,60;--on:#fff;--g1:#e2e2e2;--g2:#f4f4f4;--t1:#ececec;--bg:#f2f2f2}
:root[data-mode=light] .toast{color:var(--ink)}
.dn{display:flex;padding:3px;border-radius:16px;background:rgba(var(--fg),.06);border:1px solid rgba(var(--fg),.1);margin-left:4px}
.dn button{width:34px;height:28px;border-radius:13px;border:0;background:none;color:var(--mute);display:flex;align-items:center;justify-content:center}
.dn button.on{background:var(--grad);color:var(--on)}
.themes .sep{width:1px;align-self:stretch;background:rgba(var(--fg),.12);margin:0 2px}
.themes{display:flex;gap:8px;align-items:center}
.hdr-r{position:relative;display:flex;gap:8px;align-items:center;flex-shrink:0}
.themes.pop{position:absolute;top:calc(100% + 8px);right:0;z-index:20;padding:10px;border-radius:16px;background:var(--pop);border:1px solid rgba(var(--fg),.12);box-shadow:0 12px 30px rgba(0,0,0,.5)}
.themes .sw{width:28px;height:28px;border-radius:14px;padding:0;border:0;box-shadow:0 0 0 1px rgba(var(--fg),.28)}
.themes .sw.on{box-shadow:0 0 0 2px var(--bg),0 0 0 4px var(--ink)}
.thb{width:34px;height:34px;border-radius:17px;border:1px solid rgba(var(--fg),.14);background:rgba(var(--fg),.04);display:flex;align-items:center;justify-content:center;flex-shrink:0}
.thb i{width:16px;height:16px;border-radius:8px;background:var(--grad)}

*{box-sizing:border-box;min-width:0;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.4 Inter,system-ui,-apple-system,sans-serif}
body{min-height:100vh;background:radial-gradient(140% 520px at 50% -60px,var(--g1) 0%,var(--g2) 55%,var(--bg) 100%) no-repeat,var(--bg);overscroll-behavior:none}
a{color:var(--acc);text-decoration:none}
button{font:inherit;color:inherit;cursor:pointer;transition:transform .12s ease}
button:active{transform:scale(.97)}
button:disabled{opacity:.45;cursor:default}
button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #b794ff;outline-offset:2px}
@media (prefers-reduced-motion:reduce){button{transition:none}button:active{transform:none}}
.page{padding:20px 16px calc(96px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:16px;max-width:560px;margin:0 auto}
h1{margin:0;font-size:30px;line-height:1.1;font-weight:700;letter-spacing:-.02em}
h2{margin:0;font-size:17px;font-weight:600}
.sub{margin:4px 0 0;font-size:14px;color:var(--mute)}
.head{display:flex;align-items:flex-start;gap:12px}
.card{background:var(--card);border:var(--cardb);box-shadow:var(--cards);border-radius:18px}
.pad{padding:14px;display:flex;flex-direction:column;gap:12px}
.row{display:flex;align-items:center;gap:12px}
.col{display:flex;flex-direction:column;gap:2px;flex:1}
.name{font-size:16px;font-weight:600}
.meta{font-size:13px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lbl{font-size:13px;color:var(--mute)}
.btn{height:44px;border-radius:12px;font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:7px;border:0}
.pri{background:var(--grad);box-shadow:var(--glow);color:var(--on)}
.ok{background:linear-gradient(135deg,#2f9e6f,#22795a);color:#fff}
.ghost{border:1px solid rgba(var(--fg),.12);background:rgba(var(--fg),.03)}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.av{position:relative;flex:none;display:flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:700;box-shadow:0 0 0 2px var(--ring,transparent),0 4px 14px rgba(0,0,0,.35)}
.av img{position:absolute;inset:0;width:100%;height:100%;border-radius:50%;object-fit:cover}
.live{position:absolute;left:50%;bottom:-7px;transform:translateX(-50%);padding:1px 5px;border-radius:5px;background:#ff4d5e;color:#fff;font-size:9px;font-weight:700;line-height:12px;box-shadow:0 0 0 2px #17131f}
.tog{display:flex;flex-direction:column;align-items:center;gap:4px;background:none;border:0;padding:4px;min-width:52px;min-height:44px}
.tog i{width:42px;height:24px;border-radius:12px;position:relative;display:block;background:rgba(var(--fg),.14)}
.tog i:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:left .15s}
.tog.on i{background:var(--grad);box-shadow:0 0 14px rgba(var(--p),.45)}
.tog.on i:after{left:21px}
.tog span{font-size:11px;color:var(--mute)}
.search{display:flex;align-items:center;gap:10px;border-radius:14px;padding:0 14px;height:48px}
.search input{flex:1;background:transparent;border:0;outline:none;color:var(--ink);font:inherit;font-size:16px}
.search input::placeholder{color:#7d7a8c}
.list{padding:0 14px}
.item{display:flex;align-items:center;gap:12px;min-height:60px;border-bottom:1px solid var(--line);width:100%;background:none;border-left:0;border-right:0;border-top:0;padding:8px 0;text-align:left}
.list>.item:last-child{border-bottom:0}
.tabs{position:fixed;left:0;right:0;bottom:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--line);background:var(--tabbg);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);padding:8px 8px calc(10px + env(safe-area-inset-bottom));z-index:5}
.tab{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px;min-height:44px;color:var(--mute);font-size:12px;font-weight:500;background:none;border:0}
.tab.on{color:var(--acc);font-weight:600}
.tab.on:before{content:"";position:absolute;top:-9px;left:50%;width:28px;height:2px;margin-left:-14px;border-radius:1px;background:var(--a1);box-shadow:0 0 10px var(--a1)}
.badge{position:absolute;top:2px;left:calc(50% + 7px);min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--grad);color:var(--on);font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center}
.step{display:flex;align-items:flex-start;gap:12px;padding:7px 0}
.dot{width:20px;height:20px;margin-top:1px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;border:1.5px solid rgba(var(--fg),.18)}
.dot.done{background:var(--acc);border-color:var(--acc)}
.dot.active{border-color:var(--a1);box-shadow:0 0 10px rgba(var(--q),.7)}
.dot.error{background:#ff4d5e;border-color:#ff4d5e}
.bar{display:block;height:5px;border-radius:3px;background:rgba(var(--fg),.08);overflow:hidden;margin-top:5px}
.bar b{display:block;height:5px;border-radius:3px;background:var(--grad);box-shadow:0 0 10px rgba(var(--q),.8)}
.hero{border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:10px;background:linear-gradient(165deg,rgba(var(--p),.2) 0%,rgba(var(--p),.05) 45%,rgba(var(--fg),.02) 100%);border:1px solid rgba(var(--q),.28);box-shadow:inset 0 1px 0 rgba(var(--fg),.07),0 14px 40px rgba(var(--d),.35)}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.stat{padding:12px;display:flex;flex-direction:column;gap:2px;border-radius:16px}
.stat b{font-size:24px;font-variant-numeric:tabular-nums}
.stat span{font-size:12px;color:var(--mute)}
.stepper{display:flex;align-items:center;gap:8px;min-height:62px;border-bottom:1px solid var(--line)}
.sq{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none}
.val{min-width:52px;text-align:center;font-size:17px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
.chip{min-width:52px;height:40px;padding:0 14px;border-radius:20px;border:1px solid rgba(var(--fg),.12);background:rgba(var(--fg),.03);font-size:14px;font-weight:600;white-space:nowrap;flex-shrink:0}
.chip.on{background:var(--grad);color:var(--on);border-color:transparent;box-shadow:0 6px 16px rgba(var(--p),.35)}
.chips{display:flex;gap:8px;overflow-x:auto;margin:0 -16px;padding:2px 16px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.seg{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;padding:4px;border-radius:14px;background:rgba(var(--fg),.04);border:1px solid rgba(var(--fg),.07)}
.seg button{height:40px;border-radius:10px;border:0;background:none;font-size:13px;font-weight:600;color:var(--soft);display:flex;align-items:center;justify-content:center;gap:6px;padding:0 6px;white-space:nowrap}
.seg button small{display:block;font-size:11px;font-weight:500;opacity:.75}
.seg.two button{height:52px;flex-direction:column;gap:1px;line-height:1.15}
.seg.two button small{font-size:10.5px}
.vp .hidv{opacity:0}
.vp canvas.media{touch-action:none}
.aidone{background:rgba(52,199,89,.12);border:1px solid rgba(52,199,89,.35);border-radius:12px;padding:10px 12px;font-size:13.5px;line-height:1.45}
.seam{position:absolute;left:0;right:0;height:0;border-top:2px dashed rgba(255,255,255,.75);pointer-events:none}
.seam:after{content:"";position:absolute;left:50%;top:-7px;width:38px;height:12px;margin-left:-19px;border-radius:6px;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.5)}
.split-part{position:absolute;left:0;right:0;overflow:hidden;background-repeat:no-repeat}
.seg button.on{background:var(--grad);color:var(--on);box-shadow:0 4px 12px rgba(var(--p),.35)}
.lang{display:flex;padding:3px;border-radius:12px;background:rgba(var(--fg),.05);border:1px solid rgba(var(--fg),.08);flex:none}
.lang button{width:40px;height:30px;border-radius:9px;border:0;background:none;font-size:12px;font-weight:700;color:var(--mute)}
.lang button.on{background:rgba(var(--q),.25);color:#fff}
.shade{position:fixed;inset:0;z-index:20;display:flex;flex-direction:column;background:rgba(5,4,8,.74)}
.shade.anim{animation:fade .18s}.shade.anim .sheet{animation:up .22s ease-out}
.spv{position:sticky;top:-10px;z-index:2;display:flex;justify-content:center;margin:-10px -16px 0;padding:10px 16px 10px;background:var(--sh1)}
.sheet{border-radius:26px 26px 0 0;padding:10px 16px calc(24px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:16px;background:linear-gradient(180deg,var(--sh1) 0%,var(--sh2) 55%,var(--sh3) 100%);border-top:1px solid rgba(var(--q),.32);box-shadow:0 -20px 50px rgba(var(--d),.4);max-width:560px;width:100%;margin:0 auto;max-height:88vh;overflow-y:auto}
.nums{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.num{height:72px;border-radius:16px;border:1px solid rgba(var(--fg),.08);background:rgba(var(--fg),.04);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}
.num b{font-size:24px;line-height:1}
.num span{font-size:12px;color:var(--mute)}
.num.on{background:linear-gradient(160deg,rgba(var(--p),.38),rgba(var(--p),.12));border-color:rgba(var(--q),.85);box-shadow:0 0 20px rgba(var(--p),.35)}
.num.on span{color:#ddcbff}
.toast{position:fixed;left:16px;right:16px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:30;padding:12px 14px;border-radius:14px;background:var(--t3);border:1px solid rgba(var(--q),.3);box-shadow:0 10px 30px rgba(0,0,0,.4);font-size:14px;animation:up .2s}
.toast.err{background:#3a1d24;border-color:rgba(255,77,94,.4)}
.empty{padding:28px 16px;text-align:center;color:var(--mute);font-size:14px}
.skel{height:132px;border-radius:18px;background:linear-gradient(90deg,rgba(var(--fg),.03),rgba(var(--fg),.07),rgba(var(--fg),.03));background-size:200% 100%;animation:sk 1.2s infinite}
.th{position:relative;display:block;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:linear-gradient(135deg,var(--t1),var(--t2)) center/cover no-repeat}
.th .ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:rgba(var(--fg),.25)}
.th[style*="url"] .ph{display:none}
.tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:7px;font-size:11px;font-weight:700;background:rgba(11,10,15,.72);color:#fff;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.chip .cn{color:var(--mute);font-weight:500;margin-left:4px}
.chip.on .cn{color:rgba(255,255,255,.8)}
.chip.chav{display:inline-flex;align-items:center;gap:7px;padding-left:6px}
.pick{position:absolute;top:7px;right:7px;z-index:2;width:24px;height:24px;border-radius:12px;border:2px solid #fff;background:rgba(11,10,15,.45);display:flex;align-items:center;justify-content:center}
.pick.on{background:#fff}
.card.picked{border-color:var(--a1);box-shadow:0 0 0 2px var(--a1)}
.selbar{position:fixed;left:16px;right:16px;bottom:calc(80px + env(safe-area-inset-bottom));z-index:6;display:flex;gap:8px}
.selbar .btn{flex:1;height:50px;border-radius:15px;box-shadow:0 10px 30px rgba(0,0,0,.45)}
.btn.del{background:#ff4d5e;color:#fff}
.btn.del:disabled{background:#3a2a30;color:#8b7f86}
.btn.ghost{background:rgba(var(--fg),.05);border:1px solid rgba(var(--fg),.12);color:var(--ink)}
.toast .ta{float:right;margin:-4px -4px -4px 10px;height:28px;padding:0 12px;border-radius:9px;border:0;background:#fff;color:#0b0a0f;font-size:13px;font-weight:700}
.chip.sm{height:34px;min-width:0;padding:0 12px;font-size:13px;display:inline-flex;align-items:center}
.cgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.card.tile{padding:6px;display:flex;flex-direction:column;gap:5px;text-align:left;width:100%;min-width:0;border-radius:16px}
.card.tile .th{border-radius:11px}
.card.tile .tag{height:19px;padding:0 6px;font-size:10px}
.tl2{font-size:12.5px;font-weight:600;line-height:1.3;padding:0 3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}
.card.tile .meta{padding:0 3px}
.card.tile .meta.when{padding-bottom:3px}
.meta.when{color:var(--soft)}
.aic{background:linear-gradient(165deg,rgba(var(--p),.18),rgba(var(--fg),.02) 60%);border:1px solid rgba(var(--q),.28)}
.aic h2{display:flex;align-items:center;gap:6px}
.aic .meta{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.4}
.aitl{display:flex;flex-direction:column;gap:6px}
.aiti{text-align:left;padding:10px 12px;border-radius:12px;border:1px solid rgba(var(--fg),.1);background:rgba(var(--fg),.04);font-size:14px;font-weight:600;line-height:1.35}
.aiti.on{border-color:var(--a4);background:rgba(var(--p),.22)}
.aiwait{display:flex;align-items:center;gap:10px;font-size:14px;color:var(--soft);padding:6px 0}
.spin{width:18px;height:18px;border-radius:50%;border:2px solid rgba(var(--fg),.15);border-top-color:var(--a4);animation:sp 1s linear infinite;flex:none}
@keyframes sp{to{transform:rotate(360deg)}}
.tag.raw{background:rgba(var(--fg),.12);color:var(--soft)}
.tag.built{background:rgba(47,158,111,.85)}
.tag.busy{background:rgba(var(--p),.85)}
.tags{position:absolute;left:8px;top:8px;display:flex;gap:6px}
.dur{position:absolute;right:8px;bottom:8px}
.stage{display:flex;justify-content:center}
.edhd{margin:-12px 0 -6px;gap:10px}
.edhd .sq{width:34px;height:34px;border-radius:10px}
.edhd .name{font-size:17px;line-height:1.15}
.edhd .meta{font-size:12px}
.edhd .thb{width:28px;height:28px}
.edhd .thb i{transform:scale(.85)}
.edhd .lang{padding:2px;border-radius:10px}
.edhd .lang button{width:34px;height:24px;border-radius:8px;font-size:11px}
.edtop{position:sticky;top:0;z-index:4;display:flex;flex-direction:column;gap:12px;margin:-10px -16px 0;padding:10px 16px 8px;background:var(--tabbg);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border-bottom:1px solid var(--line)}
.vp{position:relative;overflow:hidden;border-radius:16px;background:#000;box-shadow:0 14px 40px rgba(0,0,0,.5),0 0 0 1px rgba(var(--q),.2)}
.vp .media{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.vp .media.ph{display:flex;align-items:center;justify-content:center;color:rgba(var(--fg),.25);background:linear-gradient(135deg,var(--t1),var(--t2))}
.vp .blurbg{filter:blur(12px) brightness(.8);transform:scale(1.15)}
.vp .fg{position:absolute}
.vp.drag{touch-action:none;cursor:grab}
.vp .ov{position:absolute;inset:0;pointer-events:none}
.vp .win{position:absolute;top:0;bottom:0;border:2px solid var(--a4);border-radius:6px;box-shadow:0 0 0 2000px rgba(5,4,8,.6),0 0 18px rgba(var(--p),.6)}
.playb{position:absolute;left:10px;bottom:10px;width:40px;height:40px;border-radius:50%;border:0;background:rgba(11,10,15,.7);color:#fff;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.autotag{position:absolute;right:10px;bottom:10px;gap:2px}
.plw{position:absolute;left:0;right:0;transform:translateY(-50%);text-align:center;pointer-events:none}
.pl{display:inline-block;font-family:Montserrat,Inter,sans-serif;line-height:1.22;white-space:nowrap;opacity:1}
.tl{position:relative;height:34px;border-radius:10px;background:repeating-linear-gradient(90deg,rgba(var(--fg),.05) 0 2px,transparent 2px 8px),rgba(var(--fg),.03);border:1px solid rgba(var(--fg),.07);overflow:hidden}
.tl .mo{position:absolute;top:0;bottom:0;background:rgba(var(--fg),.07)}
.tl .ph{position:absolute;top:-2px;bottom:-2px;width:2px;margin-left:-1px;background:#fff;box-shadow:0 0 6px rgba(255,255,255,.8);left:0;pointer-events:none}
.tl{cursor:pointer}
.tl .sk{position:absolute;top:0;bottom:0;z-index:1;background:repeating-linear-gradient(135deg,rgba(11,10,15,.85) 0 3px,rgba(255,77,94,.55) 3px 6px)}
.tl .sel{position:absolute;top:0;bottom:0;border-radius:8px;background:linear-gradient(180deg,rgba(var(--q),.45),rgba(var(--p),.25));border:2px solid var(--a4);box-shadow:0 0 16px rgba(var(--p),.5)}
.tlx{display:flex;justify-content:space-between;font-size:12px;color:var(--mute);font-variant-numeric:tabular-nums}
.tl{height:44px;touch-action:pan-y}
.tl .sel{cursor:grab}
.tl .hd{position:absolute;top:0;bottom:0;width:16px;margin-left:-8px;z-index:3;display:flex;align-items:center;justify-content:center;pointer-events:none}
.tl .hd::after{content:"";width:6px;height:22px;border-radius:3px;background:#fff;box-shadow:0 0 0 2px var(--a2),0 2px 8px rgba(0,0,0,.5)}
.tl.drag .sel{box-shadow:0 0 22px rgba(var(--q),.8)}
.infob{width:30px;height:30px;border-radius:15px;border:1px solid rgba(var(--fg),.22);background:rgba(var(--fg),.04);color:var(--soft);font:italic 700 15px Georgia,serif;flex-shrink:0}
.infob.on{background:#fff;color:#0b0a0f;border-color:#fff}
.tlx{align-items:center}
.tt{display:flex;align-items:center;gap:6px;font-size:14px}
.stb{width:30px;height:28px;border-radius:14px;border:1px solid rgba(var(--fg),.16);background:rgba(var(--fg),.05);color:var(--ink);display:inline-flex;align-items:center;justify-content:center;padding:0;flex-shrink:0}
.wave{display:block;width:100%;height:34px;margin-top:-4px;cursor:pointer}
.scb{height:28px;min-width:36px;padding:0 9px;border-radius:9px;border:1px solid rgba(var(--fg),.16);background:rgba(var(--fg),.05);color:var(--ink);display:inline-flex;align-items:center;justify-content:center;gap:4px;font-size:12px;font-weight:600}
.scb.on{background:var(--grad);color:var(--on);border-color:transparent}
.tl .cutm{position:absolute;top:-3px;bottom:-3px;width:2px;margin-left:-1px;background:#ff4d5e;box-shadow:0 0 6px #ff4d5e;z-index:4;pointer-events:none}
.trims{display:flex;gap:8px}
.trims .tg{flex:1;display:flex;align-items:center;gap:6px;min-width:0}
.trims .tg span{flex:1;font-size:12px;color:var(--mute);line-height:1.2}
.trims .tg span b{display:block;color:var(--ink);font-size:14px;font-variant-numeric:tabular-nums}
.trims button{width:38px;height:32px;border-radius:9px;font-size:12px;font-weight:600;flex-shrink:0}
.trim{display:flex;align-items:center;gap:8px}
.trim .t{flex:1;display:flex;flex-direction:column}
.trim .t b{font-size:17px;font-variant-numeric:tabular-nums}
.trim button{height:40px;padding:0 12px;border-radius:12px;font-size:13px;font-weight:600}
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:28px;background:none;margin:0}
input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:3px;background:linear-gradient(90deg,var(--a2) var(--p,50%),rgba(var(--fg),.12) var(--p,50%))}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:24px;height:24px;margin-top:-9px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.4),0 0 0 4px rgba(var(--p),.35)}
input[type=range]:disabled{opacity:.35}
.txt{display:flex;align-items:center;gap:8px;border-radius:14px;padding:0 6px 0 14px;height:52px;border:1px solid rgba(var(--fg),.1);background:rgba(var(--fg),.04)}
.txt input{flex:1;background:none;border:0;outline:none;color:var(--ink);font:inherit;font-size:16px}
.txt input::placeholder{color:#7d7a8c}
.aitb{width:36px;height:36px;border-radius:12px;border:0;flex:none;display:inline-flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--a1),var(--a3));color:var(--on);box-shadow:0 4px 14px rgba(var(--q),.35)}
.aitb.busy{animation:ttp 1.2s ease-in-out infinite}
@keyframes ttp{50%{opacity:.45}}
.aitb svg{width:18px;height:18px}
.sws{display:flex;gap:10px;flex-wrap:wrap}
.sw{width:40px;height:40px;border-radius:50%;border:2px solid rgba(var(--fg),.12);display:flex;align-items:center;justify-content:center;padding:0;flex:none}
.sw.on{border-color:#fff;box-shadow:0 0 0 3px rgba(var(--q),.6)}
.pre{height:52px;border-radius:12px;border:1px solid rgba(var(--fg),.1);display:flex;align-items:center;justify-content:center;padding:0 6px;background:#2a2433}
.pre.on{border-color:var(--a4);box-shadow:0 0 0 2px rgba(var(--q),.5)}
.warn{padding:12px 14px;border-radius:14px;font-size:14px;line-height:1.45;background:rgba(255,179,92,.08);border:1px solid rgba(255,179,92,.3);color:#ffd2a1}
@keyframes sk{to{background-position:-200% 0}}
@keyframes up{from{transform:translateY(24px);opacity:0}}
@keyframes fade{from{opacity:0}}
</style>
</head>
<body>
<div id="root"></div>
<div id="layer"></div>
<script>
{
var tg = window.Telegram && window.Telegram.WebApp;
var INIT = (tg && tg.initData) || "";
var CRON_MINUTE = 23;
var LANGS = ["en", "ru", "es", "de", "fr", "pt"];
var MAX_CUT = 30;

// ---------------------------------------------------------------------------
// Тексты RU / EN

var TX = {
  ru: {
    tabStreamers: "Стримеры", tabClips: "Клипы", tabNow: "Сейчас",
    loading: "Загружаю…", inList: " в списке · ", onAuto: " на авто-нарезке",
    searchPh: "Ник или ссылка twitch.tv/…", nobody: "Пока никого. Найдите стримера по нику выше и нажмите «Добавить».",
    liveFor: "В эфире ", endedAgo: function (a) { return "Стрим закончился " + a + " назад"; }, noVods: "Записей стримов нет", autoOff: "Авто выключено · ",
    cut: "Нарезать", cutting: "Идёт нарезка", top: "Топ", topClips: "Топ клипов", topRunning: function (n) { return "Топ-" + n + " идёт"; },
    auto: "Авто", autoAria: "Авто-нарезка", onAir: "в эфире", added: "В списке", add: "Добавить",
    clipFrom: "Клип от", minLen: "минимальная длина", clipTo: "Клип до", maxLen: "максимальная длина", less: "Меньше", more: "Больше",
    autoNote: "Авто: после стрима сам пришлю 10 сырых фрагментов — горизонтально, как в стриме. Клип с текстом собирается во вкладке «Клипы».",
    nowOff: " Сейчас выключено.", titleLang: "Язык заголовков", titleLangNote: "для заголовков от ИИ (скоро)",
    lastStreams: "Последние стримы", noTitle: "Без названия", processed: " · нарезан",
    removeStreamer: "Удалить стримера", removeAgain: "Нажмите ещё раз, чтобы удалить", removed: function (n) { return "Удалил " + n; },
    waitMachine: "Ждёт свободную машину GitHub", waitDetail: "обычно до минуты",
    kindTop: function (n) { return "Топ-" + n + " клипов зрителей"; }, kindRaw: function (n) { return n + " сырых фрагментов"; },
    kindCut: function (n) { return "Нарезка" + (n ? " · " + n + " " + W(n) : ""); }, kindBuild: function (f) { return "Сборка клипа · " + FMT()[f]; },
    trig: { auto: "автозапуск", app: "из приложения", bot: "командой" },
    nowTitle: "Сейчас", nextCheck: "Следующая проверка стримов в ", runsToday: "запусков сегодня", clipsToday: "клипов сегодня", inWork: "в работе",
    idle: "Сейчас ничего не обрабатывается.", idle2: "Нажмите «Нарезать» или «Топ» у стримера.", goingFor: " · идёт ",
    recent: "Недавние", of: " из ", error: "Ошибка", noAnswer: "Не ответил",
    lastStream: " · последний стрим", close: "Закрыть",
    cutTitle: "Нарезка", cutText: "Ищу лучшие моменты в записи по чату, громкости и речи — клипы зрителей не учитываю. Пришлю сырые фрагменты (±15 с), а клип с текстом соберёте во вкладке «Клипы».",
    howMany: "Сколько клипов нужно — от 1 до " + MAX_CUT, cutN: function (n) { return "Нарезать " + n + " " + W(n); }, enterNum: "Введите число от 1 до " + MAX_CUT,
    topTitle: "Топ клипов от зрителей", topText: "Самые просматриваемые клипы, которые зрители сделали на стриме. Режу их из записи: горизонтально и без титров.",
    sendTop: function (n) { return "Прислать топ-" + n + " " + W(n); },
    startedTop: function (n) { return "Запустил топ-" + n + ". Клипы придут в чат с ботом"; }, startedCut: function (n) { return "Запустил нарезку " + n + " " + W(n) + ". Придут в чат с ботом"; },
    numRange: "Число клипов — от 1 до " + MAX_CUT, addedOk: "Добавил. Авто-нарезка включена",
    clipsTitle: "Клипы", clipsSub: function (n) { return n + " " + W(n) + " за 30 дней · нажмите, чтобы собрать"; },
    view: "Вид",
    all: "Все", noClips: "Здесь появятся все клипы, которые пришлёт бот. Нажмите «Нарезать» или «Топ» у стримера.",
    kAuto: "Авто", kCut: "Нарезка", kTop: "Топ", tRaw: "сырой", tBuilt: function (f) { return "собран · " + FMT()[f]; }, tBusy: "собирается…", tNoVod: "без записи",
    editor: "Редактор", trimT: "Обрезка", start: "Начало", end: "Конец", earlier: "−1 с", later: "+1 с", sec: "с", reset: "Сбросить",
    moment: "найденный момент", format: "Формат", fWide: "16:9", fCrop: "9:16 рамка", fBlur: "9:16 размытие",
    fWideS: "как в стриме", fCropS: "рамка", fBlurS: "размытие", fSplitS: "вебка+экран",
    splitHint: "Сверху вебка, снизу экран. Двигайте каждую часть пальцем, щипок — размер, линию между ними можно тянуть.",
    splitNoCam: "Вебку сам не нашёл — поставьте её вручную в верхней части.", splitFound: "Вебку нашёл автоматически.", splitAiFound: "Вебку нашёл ИИ.", splitAiNone: "ИИ не увидел вебку в кадре — поставьте её пальцем.", camFind: "Найти вебку (ИИ)", camWait: "ИИ ищет вебку…", splitReset: "Сбросить", splitCamH: "Высота вебки",
    theme: "Цвет интерфейса", mode: "День / ночь", cutT: "Вырезать кусок", cutEnd: "конец", cutUndo: "вернуть", cutHint: "Начало вырезки отмечено. Перемотайте к концу паузы и нажмите ✂ ещё раз", cutDone: function (x) { return "Вырезал " + x + " с"; }, cutShort: "Слишком коротко — отметьте кусок подлиннее", cutBack: "Вернул кусок", size: "Размер", shift: "Сдвиг", center: "По центру", bauto: "🎯 Центр внимания", bautoHint: "Человек всегда посередине: на каждой смене кадра картинка сразу сдвигается к нему (край видео на экран не выходит). Двигаете сами — выключается.", bautoZoom: "Чтобы двигать картинку, сделайте её крупнее 100 %.", dragHint: "двигайте пальцем, щипок — размер",
    frame: "Рамка", byPeople: "По людям", byPeopleNote: "при сборке рамка пойдёт за людьми", byPeopleLive: "рамка следит за людьми", left: "левее", right: "правее",
    ttBtn: "ИИ: 3 варианта текста", ttWait: "ИИ смотрит клип и придумывает текст… обычно 10–20 с", text: "Текст", textPh: "Текст на плашке (можно пусто)", quote: "Цитата", style: "Стиль",
    build: "Собрать клип", building: "Собирается…", buildAgain: "Собрать заново",
    buildStarted: "Собираю. Готовый клип придёт в чат через 2–5 минут", noVod: "Записи этого стрима больше нет — собрать клип нельзя, только посмотреть в чате.",
    removeClip: "Убрать из списка", removeClipAgain: "Нажмите ещё раз — уберу", clipRemoved: "Убрал из списка",
    select: "Выбрать", selAll: "Выбрать все", selNone: "Снять все", selDone: "Готово",
    selHint: "Отметьте клипы, которые надо убрать из списка",
    delN: function (n) { return n ? "Удалить (" + n + ")" : "Удалить"; },
    delAgain: function (n) { return "Точно удалить " + n + " " + W(n) + "?"; },
    deleted: function (n) { return "Удалил " + n + " " + W(n); }, undo: "Вернуть", restored: "Вернул",
    cancelJob: "Отменить", cancelAgain: "Нажмите ещё раз — отменю", cancelled: "Отменено", jobCancelled: "Отменил",
    styleTitle: "Стиль плашки", presets: "Готовые", pDark: "Тёмная", pOutline: "Обводка", pNeon: "Неон", pYellow: "Жёлтая",
    plate: "Плашка", none: "Нет", opacity: "Прозрачность плашки", textColor: "Цвет текста", weight: "Толщина текста", wN: "обычный", wB: "жирный", wX: "очень жирный",
    outline: "Обводка текста", o0: "Нет", o1: "Тонкая", o2: "Толстая", position: "Положение по высоте", font: "Шрифт", pTikTok: "TikTok", pTikTokOutline: "TikTok контур", learnRetry: "Повторить", learnTitle: "Обучение ИИ", learnChip: "Обучение", learnText: "Присылайте боту в чат ссылки на TikTok / YouTube Shorts или сами видео — ролики, на которые хотите быть похожи (в TikTok: «Поделиться» → «Копировать ссылку» → вставить боту). ИИ посмотрит каждый и запомнит раскладку, длину, заголовки, плашку и монтаж. Чем больше образцов — тем точнее.", learnUrl: "Ссылка на ролик", learnAdd: "Добавить", learnGot: "Что ИИ понял", learnNone: "Пока нет образцов — пришлите первый.", learnLen: "длина", learnCaps: "заголовки капсом", learnHooks: "заголовки как в образцах", learnStyle: "Взять стиль плашки из образцов", learnStyled: "Стиль плашки взят из образцов", learnRules: "Ваши правила (ИИ будет их соблюдать)", learnRulesPh: "Например: заголовки капсом, коротко, с 💀; клип 15–25 с; начинать сразу с действия", learnSave: "Сохранить", learnSaved: "Сохранено", learnList: "Образцы", learnWait: "ИИ смотрит…", learnErr: "не получилось", learnAdded: "Добавил — ИИ посмотрит за 1–3 мин", learnOn: "учится на образцах", lay_split: "вебка сверху + экран", lay_crop: "9:16 кадр", lay_blur: "9:16 с размытием", lay_wide: "16:9", lay_other: "другое", extNote: function (x) { return "Клип длиннее фрагмента: " + x + " из записи стрима. В превью этих секунд нет, в готовом видео будут."; }, extBefore: "до начала", extAfter: "с после конца", aiWhole: "весь фрагмент, как в чате", aiTitle: "ИИ-монтажёр", aiOff: "Не подключён: нужен бесплатный ключ Gemini (секрет GEMINI_API_KEY).", aiHint: "Нажмите «Авто-монтаж» — ИИ посмотрит клип со звуком и сам обрежет его внутри фрагмента (начало — сразу с действия, конец — после фразы), вырежет пустые паузы (а паузы, где на экране что-то важное, оставит), поменяет формат (вебка сверху, если она есть), заголовок и место плашки, всё сразу видно в превью. Ничего не собирается само: проверьте, поправьте, если надо, и нажмите «Собрать клип».", aiUndo: "Вернуть как было", aiDid: "ИИ поменял:", aiCut: "обрезка", aiFmt: "формат", aiTtl: "заголовок", aiBuilding: "Готовое видео собирается — пришлю в чат через 2–3 мин (ход — во вкладке «Сейчас»).", aiSame: "ИИ оставил как было", aiIdea: "Идея", aiAuto: "Авто-монтаж", aiMore: "Ещё вариант", aiWait: "ИИ смотрит клип… обычно 10–30 с", aiAutoWait: "ИИ монтирует… обычно 10–30 с", aiCheck: "Проверьте превью: если что-то не так (текст высоко, не тот заголовок, обрезка) — поправьте ниже, потом «Собрать клип».", aiApply: "Применить", aiApplied: "Готово: обрезка, формат и заголовок от ИИ", aiNoVideo: "Без превью — ИИ решал только по тексту.", aiPauses: function (n, x) { return "убрал паузы: " + n + " (−" + x + " с)"; }, aiKept: function (n) { return "оставил пауз: " + n; }, aiNoPause: "пауз нет", skipOff: "Оставить паузы", skipOn: "Убирать паузы", skipOffNote: "Паузы оставлены — клип будет без вырезок", shape: "Форма плашки", shW: "Длина", shH: "Высота", shR: "Закругление", shL: "Между строк", pTop: "Сверху", pMid: "В центре", pBot: "Снизу", done: "Готово",
    sample: "Пример текста", openInTg: "Это приложение открывается из Telegram: в чате с ботом нажмите кнопку «App» слева от поля ввода.",
    errN: "Ошибка ", min: " мин", h: " ч", d: " дн.", hm: function (h, m) { return h + " ч " + m + " мин"; }
  },
  en: {
    tabStreamers: "Streamers", tabClips: "Clips", tabNow: "Now",
    loading: "Loading…", inList: " in the list · ", onAuto: " on auto cut",
    searchPh: "Name or twitch.tv/… link", nobody: "Nobody yet. Find a streamer by name above and tap «Add».",
    liveFor: "Live for ", endedAgo: function (a) { return "Stream ended " + a + " ago"; }, noVods: "No stream recordings", autoOff: "Auto off · ",
    cut: "Cut", cutting: "Cutting", top: "Top", topClips: "Top clips", topRunning: function (n) { return "Top " + n + " running"; },
    auto: "Auto", autoAria: "Auto cut", onAir: "live", added: "Added", add: "Add",
    clipFrom: "Clip from", minLen: "minimum length", clipTo: "Clip up to", maxLen: "maximum length", less: "Less", more: "More",
    autoNote: "Auto: after a stream I'll send 10 raw fragments — horizontal, as streamed. Build a clip with text in the «Clips» tab.",
    nowOff: " Currently off.", titleLang: "Title language", titleLangNote: "for AI titles (soon)",
    lastStreams: "Recent streams", noTitle: "Untitled", processed: " · cut",
    removeStreamer: "Remove streamer", removeAgain: "Tap again to remove", removed: function (n) { return "Removed " + n; },
    waitMachine: "Waiting for a free GitHub machine", waitDetail: "usually under a minute",
    kindTop: function (n) { return "Top " + n + " viewer clips"; }, kindRaw: function (n) { return n + " raw fragments"; },
    kindCut: function (n) { return "Cut" + (n ? " · " + n + " " + W(n) : ""); }, kindBuild: function (f) { return "Building a clip · " + FMT()[f]; },
    trig: { auto: "auto", app: "from the app", bot: "by command" },
    nowTitle: "Now", nextCheck: "Next stream check at ", runsToday: "runs today", clipsToday: "clips today", inWork: "in progress",
    idle: "Nothing is processing right now.", idle2: "Tap «Cut» or «Top» on a streamer.", goingFor: " · for ",
    recent: "Recent", of: " of ", error: "Error", noAnswer: "No answer",
    lastStream: " · last stream", close: "Close",
    cutTitle: "Cut", cutText: "I look for the best moments in the recording by chat, loudness and speech — viewer clips aren't used. You get raw fragments (±15 s); build a clip with text in the «Clips» tab.",
    howMany: "How many clips — 1 to " + MAX_CUT, cutN: function (n) { return "Cut " + n + " " + W(n); }, enterNum: "Enter a number from 1 to " + MAX_CUT,
    topTitle: "Top viewer clips", topText: "The most viewed clips viewers made on the stream. Cut from the recording: horizontal, no captions.",
    sendTop: function (n) { return "Send top " + n + " " + W(n); },
    startedTop: function (n) { return "Started top " + n + ". Clips will arrive in the bot chat"; }, startedCut: function (n) { return "Started cutting " + n + " " + W(n) + ". They'll arrive in the bot chat"; },
    numRange: "Number of clips — 1 to " + MAX_CUT, addedOk: "Added. Auto cut is on",
    clipsTitle: "Clips", clipsSub: function (n) { return n + " " + W(n) + " in 30 days · tap one to build it"; },
    view: "View",
    all: "All", noClips: "Every clip the bot sends shows up here. Tap «Cut» or «Top» on a streamer.",
    kAuto: "Auto", kCut: "Cut", kTop: "Top", tRaw: "raw", tBuilt: function (f) { return "built · " + FMT()[f]; }, tBusy: "building…", tNoVod: "no recording",
    editor: "Editor", trimT: "Trim", start: "Start", end: "End", earlier: "−1 s", later: "+1 s", sec: "s", reset: "Reset",
    moment: "found moment", format: "Format", fWide: "16:9", fCrop: "9:16 frame", fBlur: "9:16 blur",
    fWideS: "as streamed", fCropS: "frame", fBlurS: "blur", fSplitS: "cam+screen",
    splitHint: "Webcam on top, screen below. Drag each part, pinch to resize, drag the line between them.",
    splitNoCam: "Couldn't find the webcam automatically — place it by hand in the top part.", splitFound: "Webcam found automatically.", splitAiFound: "Webcam found by AI.", splitAiNone: "AI saw no webcam in the frame — place it with your finger.", camFind: "Find webcam (AI)", camWait: "AI is looking for the webcam…", splitReset: "Reset", splitCamH: "Webcam height",
    theme: "Interface color", mode: "Day / night", cutT: "Cut a piece", cutEnd: "end", cutUndo: "restore", cutHint: "Cut start marked. Move to the end of the pause and tap ✂ again", cutDone: function (x) { return "Cut " + x + " s"; }, cutShort: "Too short — mark a longer piece", cutBack: "Piece restored", size: "Size", shift: "Shift", center: "Center", bauto: "🎯 Focus on people", bautoHint: "The person stays in the middle: at every camera switch the picture moves to them at once (the video edge never shows). Moving it yourself turns this off.", bautoZoom: "Make the picture larger than 100% so it can move.", dragHint: "drag to move, pinch to resize",
    frame: "Frame", byPeople: "Follow people", byPeopleNote: "the frame will follow people when built", byPeopleLive: "frame follows people", left: "left", right: "right",
    ttBtn: "AI: 3 text ideas", ttWait: "AI is watching the clip and writing… usually 10–20 s", text: "Text", textPh: "Text on the plate (can be empty)", quote: "Quote", style: "Style",
    build: "Build clip", building: "Building…", buildAgain: "Build again",
    buildStarted: "Building. The clip will arrive in the bot chat in 2–5 minutes", noVod: "This stream's recording is gone — the clip can't be built, only watched in the chat.",
    removeClip: "Remove from the list", removeClipAgain: "Tap again to remove", clipRemoved: "Removed from the list",
    select: "Select", selAll: "Select all", selNone: "Clear", selDone: "Done",
    selHint: "Tick the clips to remove from the list",
    delN: function (n) { return n ? "Delete (" + n + ")" : "Delete"; },
    delAgain: function (n) { return "Really delete " + n + " " + W(n) + "?"; },
    deleted: function (n) { return "Deleted " + n + " " + W(n); }, undo: "Undo", restored: "Restored",
    cancelJob: "Cancel", cancelAgain: "Tap again to cancel", cancelled: "Cancelled", jobCancelled: "Cancelled",
    styleTitle: "Plate style", presets: "Presets", pDark: "Dark", pOutline: "Outline", pNeon: "Neon", pYellow: "Yellow",
    plate: "Plate", none: "None", opacity: "Plate opacity", textColor: "Text color", weight: "Text weight", wN: "regular", wB: "bold", wX: "black",
    outline: "Text outline", o0: "None", o1: "Thin", o2: "Thick", position: "Vertical position", font: "Font", pTikTok: "TikTok", pTikTokOutline: "TikTok outline", learnRetry: "Retry", learnTitle: "Teach the AI", learnChip: "Teach", learnText: "Send the bot TikTok / YouTube Shorts links or the videos themselves — clips you want yours to look like (in TikTok: Share → Copy link → paste to the bot). AI watches each one and learns the layout, length, titles, plate and editing. The more references, the better.", learnUrl: "Video link", learnAdd: "Add", learnGot: "What the AI learned", learnNone: "No references yet — send the first one.", learnLen: "length", learnCaps: "titles in caps", learnHooks: "titles like in the references", learnStyle: "Use the plate style from references", learnStyled: "Plate style taken from the references", learnRules: "Your rules (the AI will follow them)", learnRulesPh: "E.g.: titles in caps, short, with 💀; clip 15–25 s; start right with the action", learnSave: "Save", learnSaved: "Saved", learnList: "References", learnWait: "AI is watching…", learnErr: "failed", learnAdded: "Added — AI will watch it in 1–3 min", learnOn: "learns from references", lay_split: "webcam on top + screen", lay_crop: "9:16 crop", lay_blur: "9:16 blurred", lay_wide: "16:9", lay_other: "other", extNote: function (x) { return "The clip is longer than the fragment: " + x + " from the stream recording. Not in the preview, but in the final video."; }, extBefore: "before the start", extAfter: "s after the end", aiWhole: "the whole fragment, as in the chat", aiTitle: "AI editor", aiOff: "Not connected: needs a free Gemini key (secret GEMINI_API_KEY).", aiHint: "Tap “Auto edit” — AI watches the clip with sound and trims it inside the fragment (start right at the action, end after the sentence), cuts empty pauses (keeps the ones where something matters on screen), changes the format (webcam on top if there is one), the title and where the plate goes; you see it right away in the preview. Nothing is built by itself: check it, fix what you want and tap “Build clip”.", aiUndo: "Undo", aiDid: "AI changed:", aiCut: "cut", aiFmt: "format", aiTtl: "title", aiBuilding: "The final video is being built — I will send it to the chat in 2–3 min (progress in the “Now” tab).", aiSame: "AI kept it as it was", aiIdea: "Idea", aiAuto: "Auto edit", aiMore: "Another take", aiWait: "AI is watching… usually 10–30 s", aiAutoWait: "AI is editing… usually 10–30 s", aiCheck: "Check the preview: if something is off (text too high, another title, the cut) — fix it below, then “Build clip”.", aiApply: "Apply", aiApplied: "Done: AI cut, format and title applied", aiNoVideo: "No preview — AI used text only.", aiPauses: function (n, x) { return "cut pauses: " + n + " (−" + x + " s)"; }, aiKept: function (n) { return "kept pauses: " + n; }, aiNoPause: "no pauses", skipOff: "Keep the pauses", skipOn: "Cut the pauses", skipOffNote: "Pauses are kept — the clip has no jump cuts", shape: "Plate shape", shW: "Width", shH: "Height", shR: "Corners", shL: "Line spacing", pTop: "Top", pMid: "Middle", pBot: "Bottom", done: "Done",
    sample: "Sample text", openInTg: "Open this app from Telegram: in the bot chat tap the «App» button left of the message field.",
    errN: "Error ", min: " min", h: " h", d: " d", hm: function (h, m) { return h + " h " + m + " min"; }
  }
};
var LANG = "ru";
try { LANG = localStorage.getItem("uiLang") === "en" ? "en" : "ru"; } catch (e) {}
function t(k) {
  var v = TX[LANG][k];
  if (v === undefined) v = TX.ru[k];
  if (typeof v === "function") return v.apply(null, Array.prototype.slice.call(arguments, 1));
  return v;
}
function W(n) {
  if (LANG === "en") return n === 1 ? "clip" : "clips";
  var a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return "клип";
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return "клипа";
  return "клипов";
}
function FMT() { return { wide: t("fWide"), crop: t("fCrop"), blur: t("fBlur") }; }

// ---------------------------------------------------------------------------
// Состояние

var S = { tab: "list", streamers: [], jobs: [], stats: {}, open: null, q: "", results: [], sheet: null, sheetKind: "top", topN: 5, runN: "8",
  loading: true, error: "", history: {}, confirmDel: false, pending: {},
  clips: null, edit: null, ed: null, confirmClipDel: false, thumbs: {} };
// как показывать клипы: канал и плитки / карточки
S.cv = Object.assign({ ch: "all", grid: true }, loadJSON("clipView", {}));
try { S.runN = localStorage.getItem("cutN") || "8"; } catch (e) {}
var root = document.getElementById("root");
var layer = document.getElementById("layer");

var I = {
  back5: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/></svg>',
  fwd5: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/></svg>',
  cut: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.6L20 18M8.6 16.4L20 6"/></svg>',
  sun: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>',
  moon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  people: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1-3.4 3.7-5.2 7-5.2s6 1.8 7 5.2"/></svg>',
  film: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M10 9.5v5l4.2-2.5z"/></svg>',
  clock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l2.8 1.8"/></svg>',
  pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5.5" width="4" height="13" rx="1"/><rect x="13.5" y="5.5" width="4" height="13" rx="1"/></svg>',
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M8 5.5v13l10-6.5z"/></svg>',
  rank: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 19v-6M12 19V6M18 19v-9"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7d7a8c" stroke-width="1.5" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>',
  minus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 12h12"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 12h12M12 6v12"/></svg>',
  grid: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
  rows: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/></svg>',
  arrow: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#0b0a0f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  x: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  spark: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
  wand: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19L15.5 8.5M14 5l.6 1.4L16 7l-1.4.6L14 9l-.6-1.4L12 7l1.4-.6zM18.5 10.5l.4 1 1 .4-1 .4-.4 1-.4-1-1-.4 1-.4z"/></svg>',
  brush: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4.5l5 5-7.5 7.5h-5v-5z"/><path d="M7 17l-2.5 2.5"/></svg>',
  person: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="8" r="3"/><path d="M6.5 19c.8-3 2.9-4.6 5.5-4.6s4.7 1.6 5.5 4.6"/><path d="M3.5 7V4.5h2.5M20.5 7V4.5H18M3.5 17v2.5h2.5M20.5 17v2.5H18"/></svg>',
  quote: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 18v-5.5C5 9 6.5 7 9.5 6M13 18v-5.5C13 9 14.5 7 17.5 6"/></svg>',
  none: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ff8a96" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="7.5"/><path d="M6.8 17.2L17.2 6.8"/></svg>'
};

function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function haptic(kind) {
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (kind === "ok" || kind === "err") tg.HapticFeedback.notificationOccurred(kind === "ok" ? "success" : "error");
    else tg.HapticFeedback.impactOccurred("light");
  } catch (e) {}
}
function ago(ms) {
  var m = Math.max(1, Math.round((Date.now() - ms) / 60000));
  if (m < 60) return m + t("min");
  var h = Math.round(m / 60);
  if (h < 24) return h + t("h");
  return Math.round(h / 24) + t("d");
}
function dur(sec) {
  var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? t("hm", h, m) : m + t("min");
}
function mmss(sec) {
  sec = Math.max(0, Math.round(sec));
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}
function hhmm(ms) {
  var d = new Date(ms);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function nextCheck() {
  var d = new Date();
  var n = new Date(d.getTime());
  n.setUTCMinutes(CRON_MINUTE, 0, 0);
  if (n <= d) n = new Date(n.getTime() + 3600000);
  return hhmm(n.getTime());
}
var HUES = [["#3b1d6e", "#8b5cf6"], ["#0b3a44", "#2aa3b8"], ["#4a2208", "#d9822b"], ["#4c0b2c", "#e0467c"], ["#0d3b22", "#34a36b"], ["#0f2557", "#3b82f6"]];
function av(url, name, size, ring) {
  var h = 0, s = String(name || "?");
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  var c = HUES[h % HUES.length];
  return '<span class="av" style="width:' + size + "px;height:" + size + "px;font-size:" + Math.round(size * 0.4) +
    "px;background:linear-gradient(150deg," + c[0] + "," + c[1] + ");--ring:" + (ring || "rgba(var(--fg),.08)") + '">' +
    esc(s.charAt(0).toUpperCase()) + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" onerror="this.remove()">' : "");
}

function api(path, body) {
  return fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { "X-Init-Data": INIT, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (!r.ok || (d.error && !d.ok)) throw new Error(d.error || t("errN") + r.status);
      return d;
    });
  });
}
var toastTimer;
function toast(text, bad) {
  clearTimeout(toastTimer);
  var el = document.getElementById("toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; document.body.appendChild(el); }
  el.className = "toast" + (bad ? " err" : "");
  el.textContent = text;
  el.style.display = "block";
  toastTimer = setTimeout(function () { el.style.display = "none"; }, 3200);
  haptic(bad ? "err" : "ok");
}
function fail(e) { toast(e.message || String(e), true); }
// тост с кнопкой (например «Вернуть»): держится дольше обычного
function toastAct(text, label, act, ms) {
  toast(text);
  clearTimeout(toastTimer);
  var el = document.getElementById("toast");
  if (!el.dataset.on) { el.dataset.on = "1"; el.addEventListener("click", onClick); }
  el.innerHTML = '<button class="ta" data-act="' + act + '">' + esc(label) + "</button>" + esc(text);
  toastTimer = setTimeout(function () { el.style.display = "none"; }, ms);
}
function hideToast() { var el = document.getElementById("toast"); if (el) el.style.display = "none"; }

function activeJobs() {
  return S.jobs.filter(function (j) {
    return (j.status === "queued" || j.status === "running") && Date.now() - j.updated < 4 * 3600000;
  });
}
function jobFor(login, mode) {
  return activeJobs().find(function (j) { return j.login === login && j.mode === mode; });
}
function buildJob(clipId) {
  return activeJobs().find(function (j) { return j.mode === "build" && j.clip === clipId; });
}
function byLogin(login) { return S.streamers.find(function (s) { return s.login === login; }); }
function clipById(id) { return (S.clips || []).find(function (c) { return c.id === id; }); }

// ---------------------------------------------------------------------------
// Превью клипов: картинку отдаёт Worker (/api/thumb), она приходит blob'ом

var thumbQueue = [], thumbBusy = 0;
function thumbKey(c, built) { return c.id + (built ? ":b" : ""); }
function thumbStyle(key) {
  var u = S.thumbs[key];
  return u && u !== "x" ? "background-image:url('" + u + "')" : "";
}
function needThumb(c) {
  if (!c.thumb) return;
  var key = thumbKey(c);
  if (S.thumbs[key] !== undefined) return;
  S.thumbs[key] = null;
  thumbQueue.push(c.id);
  pumpThumbs();
}
function pumpThumbs() {
  while (thumbBusy < 4 && thumbQueue.length) {
    var id = thumbQueue.shift();
    thumbBusy++;
    fetch("/api/thumb?id=" + encodeURIComponent(id), { headers: { "X-Init-Data": INIT } })
      .then(function (r) { if (!r.ok) throw new Error(); return r.blob(); })
      .then((function (key) { return function (b) { S.thumbs[key] = URL.createObjectURL(b); paintThumbs(key); }; })(id))
      .catch((function (key) { return function () { S.thumbs[key] = "x"; }; })(id))
      .then(function () { thumbBusy--; pumpThumbs(); });
  }
}
function paintThumbs(key) {
  var els = document.querySelectorAll('[data-th="' + key + '"]');
  for (var i = 0; i < els.length; i++) els[i].style.backgroundImage = "url('" + S.thumbs[key] + "')";
  if (S.edit === key && !document.getElementById("vid")) render();
}

// ---------------------------------------------------------------------------
// Общие куски

// Цвет интерфейса: фиолетовый, красный, синий, чёрно-белый (запоминается на телефоне)
var THEMES = { purple: ["linear-gradient(135deg,#a974ff,#6d33e0)", "#1d1529", "#0b0a0f"], red: ["linear-gradient(135deg,#ff6b6b,#b5172a)", "#26121a", "#0f0a0b"],
  blue: ["linear-gradient(135deg,#60a5fa,#1d4ed8)", "#111a2b", "#090b10"], mono: ["linear-gradient(135deg,#fff 0 50%,#111 50% 100%)", "#111111", "#000000"] };
var THEME = loadJSON("theme", "purple"), MODE = loadJSON("mode", "dark");  // MODE: dark (ночь) / light (день)
function applyTheme() {
  if (!THEMES[THEME]) THEME = "purple";
  var de = document.documentElement;
  if (THEME === "purple") delete de.dataset.theme; else de.dataset.theme = THEME;
  if (MODE === "light") de.dataset.mode = "light"; else delete de.dataset.mode;
  var light = MODE === "light";
  try { if (tg) { tg.setHeaderColor(light ? "#ffffff" : THEMES[THEME][1]); tg.setBackgroundColor(light ? "#f3f2f7" : THEMES[THEME][2]); } } catch (e) {}
}
applyTheme();
function langSwitch() {
  return '<div class="hdr-r"><button class="thb" aria-label="' + t("theme") + '" data-act="theme-open"><i></i></button>' +
    '<div class="lang" role="group" aria-label="Language">' + ["ru", "en"].map(function (l) {
    return '<button class="' + (LANG === l ? "on" : "") + '" aria-pressed="' + (LANG === l) + '" data-act="lang" data-v="' + l + '">' + l.toUpperCase() + "</button>";
  }).join("") + "</div>" +
    (S.themeOpen ? '<div class="themes pop">' + Object.keys(THEMES).map(function (k) {
      return '<button class="sw' + (THEME === k ? " on" : "") + '" aria-label="' + k + '" style="background:' + THEMES[k][0] + '" data-act="theme" data-v="' + k + '"></button>';
    }).join("") +
    // день / ночь — отдельный переключатель рядом с цветами
    '<span class="sep"></span><span class="dn" role="group" aria-label="' + t("mode") + '">' +
    '<button class="' + (MODE === "light" ? "on" : "") + '" aria-label="day" data-act="mode" data-v="light">' + I.sun + "</button>" +
    '<button class="' + (MODE !== "light" ? "on" : "") + '" aria-label="night" data-act="mode" data-v="dark">' + I.moon + "</button></span></div>" : "") + "</div>";
}
function pageHead(title, sub) {
  return '<div class="head"><div class="col"><h1>' + title + '</h1><p class="sub">' + sub + "</p></div>" + langSwitch() + "</div>";
}
function statusLine(s) {
  if (s.live) return { text: t("liveFor") + dur((Date.now() - s.liveSince) / 1000), color: "#ff8a96" };
  var x = s.lastEnded ? t("endedAgo", ago(s.lastEnded)) : t("noVods");
  return { text: (s.enabled ? "" : t("autoOff")) + x, color: "var(--mute)" };
}
function runButtons(s, big) {
  var r = jobFor(s.login, "run"), tp = jobFor(s.login, "top");
  var h = big ? "48px" : "44px";
  return '<div class="grid2">' +
    '<button class="btn ' + (r ? "ok" : "pri") + '" style="height:' + h + '" data-act="run" data-login="' + esc(s.login) + '">' + I.play + (r ? t("cutting") : t("cut")) + "</button>" +
    '<button class="btn ghost" style="height:' + h + '" data-act="top" data-login="' + esc(s.login) + '">' + I.rank + (tp ? t("topRunning", tp.n) : (big ? t("topClips") : t("top"))) + "</button></div>";
}
function toggle(on, login) {
  return '<button class="tog' + (on ? " on" : "") + '" aria-pressed="' + on + '" aria-label="' + t("autoAria") + '" data-act="auto" data-login="' + esc(login) + '"><i></i><span>' + t("auto") + "</span></button>";
}

// ---------------------------------------------------------------------------
// Стримеры

function viewList() {
  var on = S.streamers.filter(function (s) { return s.enabled; }).length;
  var h = pageHead(t("tabStreamers"), S.loading ? t("loading") : S.streamers.length + t("inList") + on + t("onAuto")) +
    '<div style="display:flex;flex-direction:column;gap:8px"><div class="card search">' + I.search +
    '<input id="q" value="' + esc(S.q) + '" placeholder="' + esc(t("searchPh")) + '" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></div>' +
    '<div id="results"></div></div>';
  if (S.loading) return h + '<div class="skel"></div><div class="skel"></div>';
  if (S.error) return h + '<div class="card empty">' + esc(S.error) + "</div>";
  if (!S.streamers.length) return h + '<div class="card empty">' + t("nobody") + "</div>";
  S.streamers.forEach(function (s) {
    var st = statusLine(s);
    h += '<div class="card" style="padding:14px;display:flex;flex-direction:column;gap:14px"><div class="row">' +
      '<button class="row" style="flex:1;background:none;border:0;padding:0;text-align:left" data-act="open" data-login="' + esc(s.login) + '">' +
      av(s.avatar, s.display, 46, s.live ? "#ff4d5e" : "") + (s.live ? '<span class="live">LIVE</span>' : "") + "</span>" +
      '<span class="col"><span class="name">' + esc(s.display) + '</span><span class="meta" style="color:' + st.color + '">' + esc(st.text) + "</span></span></button>" +
      toggle(s.enabled, s.login) + "</div>" + runButtons(s) + "</div>";
  });
  return h;
}

function viewResults() {
  var box = document.getElementById("results");
  if (!box) return;
  if (!S.results.length) { box.innerHTML = ""; return; }
  box.innerHTML = '<div class="card list">' + S.results.map(function (r) {
    return '<button class="item" data-act="add" data-login="' + esc(r.login) + '">' + av(r.avatar, r.display, 36) + "</span>" +
      '<span class="col"><span style="font-size:15px;font-weight:600">' + esc(r.display) + '</span><span class="meta">' + (r.live ? t("onAir") : "twitch.tv/" + esc(r.login)) + "</span></span>" +
      '<span style="font-size:14px;font-weight:600;color:' + (r.added ? "var(--mute)" : "var(--acc)") + '">' + (r.added ? t("added") : t("add")) + "</span></button>";
  }).join("") + "</div>";
}

function viewStreamer() {
  var s = byLogin(S.open);
  if (!s) { S.open = null; return viewList(); }
  var c = s.settings;
  var steppers = [
    ["min_len", t("clipFrom"), t("minLen"), c.min_len + " " + t("sec"), 5],
    ["max_len", t("clipTo"), t("maxLen"), c.max_len + " " + t("sec"), 5]
  ];
  var h = '<div style="display:flex;align-items:center;gap:14px">' + av(s.avatar, s.display, 64, "rgba(var(--q),.55)") +
    (s.live ? '<span class="live">LIVE</span>' : "") + "</span>" +
    '<div class="col"><h1 style="font-size:24px">' + esc(s.display) + '</h1><a href="https://twitch.tv/' + esc(s.login) + '" data-act="link" style="font-size:14px">twitch.tv/' + esc(s.login) + "</a></div>" +
    toggle(s.enabled, s.login) + "</div>" + runButtons(s, true) +
    '<p style="margin:-6px 2px 0;font-size:13px;line-height:1.45;color:var(--mute)">' + t("autoNote") + (s.enabled ? "" : t("nowOff")) + "</p>" +
    '<section class="card" style="padding:4px 14px;display:flex;flex-direction:column">';
  steppers.forEach(function (st) {
    h += '<div class="stepper"><span class="col"><span style="font-size:15px;font-weight:500">' + st[1] + '</span><span style="font-size:12px;color:var(--mute)">' + st[2] + "</span></span>" +
      '<button class="sq ghost" aria-label="' + t("less") + '" data-act="step" data-f="' + st[0] + '" data-d="-' + st[4] + '">' + I.minus + "</button>" +
      '<span class="val">' + st[3] + "</span>" +
      '<button class="sq ghost" aria-label="' + t("more") + '" data-act="step" data-f="' + st[0] + '" data-d="' + st[4] + '">' + I.plus + "</button></div>";
  });
  h += '<div style="display:flex;flex-direction:column;gap:10px;padding:14px 0"><span class="col"><span style="font-size:15px;font-weight:500">' + t("titleLang") + '</span><span style="font-size:12px;color:var(--mute)">' + t("titleLangNote") + '</span></span><div style="display:flex;flex-wrap:wrap;gap:8px">' +
    LANGS.map(function (g) {
      return '<button class="chip' + (c.lang === g ? " on" : "") + '" data-act="set" data-f="lang" data-v="' + g + '">' + g.toUpperCase() + "</button>";
    }).join("") + "</div></div></section>";
  var hist = S.history[s.login];
  h += '<section style="display:flex;flex-direction:column;gap:8px"><h2>' + t("lastStreams") + '</h2><div class="card list">';
  if (!hist) h += '<div class="empty">' + t("loading") + "</div>";
  else if (!hist.length) h += '<div class="empty">' + t("noVods") + "</div>";
  else hist.forEach(function (v) {
    var d = new Date(v.created);
    h += '<a class="item" href="' + esc(v.url) + '" data-act="link" style="color:var(--ink)"><span class="col"><span class="meta" style="color:var(--ink);font-size:14px;font-weight:500">' + esc(v.title || t("noTitle")) + "</span>" +
      '<span style="font-size:12px;color:var(--mute)">' + d.getDate() + "." + String(d.getMonth() + 1).padStart(2, "0") + " · " + dur(v.seconds) + (v.processed ? t("processed") : "") + "</span></span>" +
      '<span style="color:var(--mute);display:flex">' + I.arrow + "</span></a>";
  });
  h += "</div></section>" +
    '<button class="btn" style="height:48px;border-radius:14px;border:1px solid rgba(255,77,94,.28);background:rgba(255,77,94,.06);color:#ff8a96" data-act="remove" data-login="' + esc(s.login) + '">' +
    (S.confirmDel ? t("removeAgain") : t("removeStreamer")) + "</button>";
  return h;
}

// ---------------------------------------------------------------------------
// Клипы

function clipTags(c) {
  var k = { auto: t("kAuto"), cut: t("kCut"), top: t("kTop") }[c.kind] || "";
  var st;
  if (buildJob(c.id)) st = '<span class="tag busy">' + t("tBusy") + "</span>";
  else if (c.built) st = '<span class="tag built">' + esc(t("tBuilt", c.built.format)) + "</span>";
  else if (!c.vod) st = '<span class="tag raw">' + t("tNoVod") + "</span>";
  else st = '<span class="tag raw">' + t("tRaw") + "</span>";
  return '<span class="tags">' + '<span class="tag">' + k + "</span>" + st + "</span>";
}
function viewClips() {
  var all = S.clips || [];
  var h = pageHead(t("clipsTitle"), S.clips ? t("clipsSub", all.length) : t("loading"));
  if (!S.clips) return h + '<div class="skel" style="height:220px"></div><div class="skel" style="height:220px"></div>';
  if (!all.length) return h + '<div class="card empty">' + t("noClips") + "</div>";
  var V = S.cv;
  var who = [], cnt = {};
  all.forEach(function (c) {
    if (!cnt[c.login]) { who.push(c.login); cnt[c.login] = 0; }
    cnt[c.login]++;
  });
  if (V.ch !== "all" && !cnt[V.ch]) V.ch = "all";
  var list = all.filter(function (c) { return V.ch === "all" || c.login === V.ch; });
  if (S.sel) {
    // режим выбора: отмечаем клипы и удаляем пачкой
    var n = selCount(), allOn = list.length && list.every(function (c) { return S.sel[c.id]; });
    h += '<div class="chips"><button class="chip sm" data-act="sel-off">' + t("selDone") + "</button>" +
      '<button class="chip sm' + (allOn ? " on" : "") + '" data-act="sel-all">' + (allOn ? t("selNone") : t("selAll")) + ' <span class="cn">' + list.length + "</span></button></div>" +
      '<div class="meta" style="margin:-4px 2px 0">' + t("selHint") + "</div>";
    h += '<div class="selbar"><button class="btn del" data-act="sel-del"' + (n ? "" : " disabled") + ">" + (S.selConfirm && n ? t("delAgain", n) : t("delN", n)) + "</button></div>";
  } else
  // вид (плитки / карточки), выбор и каналы
  h += '<div class="chips"><button class="chip sm" aria-label="' + t("view") + '" data-act="cv" data-f="grid" data-v="' + (V.grid ? "0" : "1") + '">' + (V.grid ? I.rows : I.grid) + "</button>" +
    '<button class="chip sm" data-act="sel-on">' + t("select") + "</button>" +
    '<button class="chip' + (V.ch === "all" ? " on" : "") + '" data-act="cv" data-f="ch" data-v="all">' + t("all") + ' <span class="cn">' + all.length + "</span></button>" +
    (who.length > 1 ? who.map(function (l) {
      var c = all.find(function (x) { return x.login === l; }), s = byLogin(l) || {};
      return '<button class="chip chav' + (V.ch === l ? " on" : "") + '" data-act="cv" data-f="ch" data-v="' + esc(l) + '">' + av(s.avatar, c.display, 24) + "</span>" +
        esc(c.display || l) + ' <span class="cn">' + cnt[l] + "</span></button>";
    }).join("") : "") + "</div>";
  // новые сверху, самые старые внизу
  list.sort(function (a, b) { return b.created - a.created || a.n - b.n; });
  var items = list.map(V.grid ? clipTile : clipCard).join("");
  return h + (V.grid ? '<div class="cgrid">' + items + "</div>" : items) + (S.sel ? '<div style="height:64px"></div>' : "");
}
// Удаление с «Вернуть»: клипы сразу пропадают из списка, а на сервер запрос уходит через 5 секунд.
function removeClips(ids) {
  flushRemove();
  var gone = (S.clips || []).filter(function (c) { return ids.indexOf(c.id) >= 0; });
  S.clips = (S.clips || []).filter(function (c) { return ids.indexOf(c.id) < 0; });
  S.sel = null; S.selConfirm = false;
  S.delPending = { ids: ids, clips: gone, timer: setTimeout(flushRemove, 5000) };
  render();
  toastAct(t("deleted", ids.length), t("undo"), "undo-del", 5000);
}
function flushRemove() {
  var p = S.delPending;
  if (!p) return;
  clearTimeout(p.timer); S.delPending = null;
  api("clip-remove", { ids: p.ids }).then(function () {
    p.ids.forEach(function (id) { try { localStorage.removeItem("ed:" + id); } catch (e) {} });
  }).catch(function (e) {
    // не вышло — возвращаем клипы в список, чтобы не казалось, что они удалены
    S.clips = p.clips.concat(S.clips || []); render(); fail(e);
  });
}
function undoRemove() {
  var p = S.delPending;
  if (!p) return;
  clearTimeout(p.timer); S.delPending = null;
  S.clips = p.clips.concat(S.clips || []);
  hideToast(); toast(t("restored")); render();
}
document.addEventListener("visibilitychange", function () { if (document.hidden) flushRemove(); });
function selCount() { return Object.keys(S.sel || {}).length; }
// В режиме выбора нажатие отмечает клип, а не открывает редактор.
function clipAct(c) {
  return S.sel ? ' data-act="sel" data-id="' + esc(c.id) + '"' : ' data-act="edit" data-id="' + esc(c.id) + '"';
}
function pickMark(c) {
  return S.sel ? '<span class="pick' + (S.sel[c.id] ? " on" : "") + '">' + (S.sel[c.id] ? I.check : "") + "</span>" : "";
}
// когда бот нашёл клип: «11.12, 08:19» (в этом году без года)
function foundAt(ms) {
  var d = new Date(ms), p = function (n) { return (n < 10 ? "0" : "") + n; };
  return p(d.getDate()) + "." + p(d.getMonth() + 1) + (d.getFullYear() === new Date().getFullYear() ? "" : "." + d.getFullYear()) +
    ", " + p(d.getHours()) + ":" + p(d.getMinutes());
}
function clipThumb(c) {
  if (!c.mp) needThumb(c);
  return '<span class="th" data-th="' + esc(thumbKey(c)) + '" style="' + (c.mp ? "background-image:url('" + esc(c.mp) + "')" : thumbStyle(thumbKey(c))) + '"><span class="ph">' + I.film + "</span>";
}
function clipLine(c) { return c.quote ? "«" + c.quote + "»" : c.title ? "«" + c.title + "»" : c.why || c.stream_title || ""; }
function clipCard(c) {
  var s = byLogin(c.login) || {};
  var meta = "#" + c.n + (c.views ? " · 👁 " + c.views : c.score ? " · ⭐ " + (Math.round(c.score * 10) / 10) : "");
  return '<button class="card' + (S.sel && S.sel[c.id] ? " picked" : "") + '" style="padding:10px;display:flex;flex-direction:column;gap:10px;text-align:left;width:100%"' + clipAct(c) + ">" +
    clipThumb(c) + clipTags(c) + pickMark(c) +
    '<span class="tag dur">' + mmss(c.win[1] - c.win[0]) + "</span></span>" +
    '<span class="row" style="gap:10px;padding:0 4px 4px">' + av(s.avatar, c.display, 32) + "</span>" +
    '<span class="col"><span class="meta" style="color:var(--ink);font-size:14px;font-weight:600">' + esc(clipLine(c) || c.display) + "</span>" +
    '<span class="meta">' + esc(c.display) + " · " + esc(meta) + "</span>" +
    '<span class="meta when">🕒 ' + foundAt(c.created) + "</span></span>" +
    '<span style="color:var(--mute);display:flex">' + I.arrow + "</span></span></button>";
}
// компактная плитка: две в ряд
function clipTile(c) {
  var st = buildJob(c.id) ? '<span class="tag busy">' + t("tBusy") + "</span>" : c.built ? '<span class="tag built">✓ ' + esc(FMT()[c.built.format] || "") + "</span>" : "";
  return '<button class="card tile' + (S.sel && S.sel[c.id] ? " picked" : "") + '"' + clipAct(c) + ">" + clipThumb(c) +
    '<span class="tags">' + st + "</span>" + pickMark(c) +
    '<span class="tag dur">' + mmss(c.win[1] - c.win[0]) + "</span></span>" +
    '<span class="tl2">' + esc(clipLine(c) || c.display) + "</span>" +
    '<span class="meta" style="font-size:11px">' + esc(c.display) + " · #" + c.n + "</span>" +
    '<span class="meta when" style="font-size:11px">🕒 ' + foundAt(c.created) + "</span></button>";
}

// ---------------------------------------------------------------------------
// Редактор

var PLATE = { white: "255,255,255", black: "17,17,17", purple: "138,75,255", yellow: "255,210,31", red: "255,59,78" };
var PRESETS = [
  ["pTikTok", { font: "tiktok", bg: "white", opacity: 100, color: "black", weight: 700, outline: 0, px: 0.45, py: 0.22, rad: 0.32, lh: 1.12 }],
  ["pTikTokOutline", { font: "tiktok", bg: "none", opacity: 100, color: "white", weight: 700, outline: 1 }],
  ["pDark", { bg: "black", opacity: 75, color: "white", weight: 700, outline: 0 }],
  ["pOutline", { bg: "none", opacity: 100, color: "white", weight: 900, outline: 2 }],
  ["pNeon", { bg: "purple", opacity: 90, color: "white", weight: 900, outline: 0 }],
  ["pYellow", { bg: "yellow", opacity: 100, color: "black", weight: 900, outline: 0 }]
];
var POS_Y = { top: 0.16, middle: 0.5, bottom: 0.8 };
// форма плашки (как в plate.py): [меньше, больше, по умолчанию] — поля по бокам и сверху-снизу, закругление, межстрочный
var SHAPE = { px: [0.2, 3, 0.6], py: [0.05, 1.5, 0.34], rad: [0, 1, 0.38], lh: [0.8, 2.2, 1.22] };
var DEFAULT_STYLE = { bg: "white", opacity: 100, color: "black", weight: 700, outline: 0, pos: "top", y: 0.16, px: 0.6, py: 0.34, rad: 0.38, lh: 1.22, font: "tiktok" };
var FONT_CSS = { tiktok: "'TikTok Sans'", montserrat: "Montserrat" };
function fontCss(st) { return FONT_CSS[st.font] || FONT_CSS.tiktok; }
// толщина: 500 / 700 / 900 (старые 800 → 700)
function fixWeight(st) { st.weight = st.weight >= 850 ? 900 : st.weight >= 600 ? 700 : 500; if (!FONT_CSS[st.font]) st.font = "tiktok"; }
function shapeOf(st, k) { var v = st[k]; return v == null || isNaN(v) ? SHAPE[k][2] : v; }

function loadJSON(key, def) {
  try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v || def; } catch (e) { return def; }
}
function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }

// клип — в пределах сырого фрагмента (тот же материал, что пришёл в чат)
var EXTEND = 0;
// вырезанные паузы, которые попадают в выбранный кусок (если не выключены)
function edSkips(ed) {
  if (!ed || ed.skipOff || !ed.skips) return [];
  return ed.skips.map(function (p) { return [Math.max(p[0], ed.start), Math.min(p[1], ed.end)]; })
    .filter(function (p) { return p[1] - p[0] >= 0.3; });
}
function skipSum(ed) { return edSkips(ed).reduce(function (t0, p) { return t0 + p[1] - p[0]; }, 0); }
function lims(c) { return c.vod ? [Math.max(0, c.win[0] - EXTEND), c.win[1] + EXTEND] : [c.win[0], c.win[1]]; }
function openEditor(id) {
  var c = clipById(id);
  if (!c) return;
  var saved = loadJSON("ed:" + id, null);
  var b = c.built || {};
  S.ed = saved || {
    start: b.start || c.win[0], end: b.end || c.win[1],  // весь сырой фрагмент, как в чате
    format: b.format || (c.cam ? "split" : loadJSON("fmt", "crop") === "split" ? "crop" : loadJSON("fmt", "crop")), frame: 0.5, auto: true, text: b.text || "",
    style: Object.assign({}, DEFAULT_STYLE, loadJSON("plateStyle", {}))
  };
  if (S.ed.style.y == null) S.ed.style.y = POS_Y[S.ed.style.pos] || 0.16;
  fixWeight(S.ed.style);
  if (S.ed.zoom == null) S.ed.zoom = b.zoom || 1.35;
  if (S.ed.bx == null) S.ed.bx = b.bx == null ? 0.5 : b.bx;
  if (S.ed.bauto == null) S.ed.bauto = !saved;  // новый клип — «центр внимания» включён
  if (!saved && !b.format && S.ed.format === "split") S.ed.style.y = splitOf(c, S.ed).r;  // заголовок на стыке, как в нарезках
  S.edit = id; S.confirmClipDel = false; S.vt = null; S.cutA = null;
  render();
  window.scrollTo(0, 0);
}
function saveEd() {
  if (!S.edit || !S.ed) return;
  saveJSON("ed:" + S.edit, S.ed);
  saveJSON("fmt", S.ed.format);
  saveJSON("plateStyle", S.ed.style);
}

function strokeShadow(px, rgb) {
  if (!px) return "none";
  var d = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0], [-.7, -.7], [.7, .7], [-.7, .7], [.7, -.7]];
  return d.map(function (p) { return (p[0] * px).toFixed(1) + "px " + (p[1] * px).toFixed(1) + "px 0 rgb(" + rgb + ")"; }).join(",");
}
function contrastRgb(name) {
  var p = PLATE[name].split(",").map(Number);
  return (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255 > 0.55 ? "0,0,0" : "255,255,255";
}
// Перенос и размер шрифта — как в plate.py: не больше 2 строк, шрифт уменьшается, пока не влезет.
var measureCtx = document.createElement("canvas").getContext("2d");
function wrapWords(words, maxW) {
  var lines = [];
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (lines.length && measureCtx.measureText(lines[lines.length - 1] + " " + w).width <= maxW) lines[lines.length - 1] += " " + w;
    else {
      if (measureCtx.measureText(w).width > maxW) return null;
      lines.push(w);
    }
  }
  return lines.length <= 2 ? lines : null;
}
function fitPlate(txt, weight, w, hgt, fam) {
  fam = fam || FONT_CSS.tiktok;
  var vertical = hgt > w;
  var base = vertical ? 0.062 * w : 0.058 * hgt, maxW = w * (vertical ? 0.82 : 0.62);
  var step = base * 2 / 63, words = txt.split(" "), size, lines;
  for (size = base; size >= base * 0.55; size -= step) {
    measureCtx.font = weight + " " + size.toFixed(2) + "px " + fam;
    lines = wrapWords(words, maxW);
    if (lines) return { lines: lines, size: size };
  }
  size += step;
  measureCtx.font = weight + " " + size.toFixed(2) + "px " + fam;
  lines = [""];
  for (var i = 0; i < txt.length; i++) {
    var cur = lines[lines.length - 1];
    if (cur && measureCtx.measureText(cur + txt[i]).width > maxW) lines.push(txt[i]); else lines[lines.length - 1] = cur + txt[i];
  }
  if (lines.length > 2) { lines = lines.slice(0, 2); lines[1] = lines[1].slice(0, -1) + "…"; }
  return { lines: lines, size: size };
}
// Плашка в превью: те же пропорции, что в plate.py. Прозрачность — только у плашки, текст всегда плотный.
// эмодзи без обводки (как в готовом видео): обводка — только у букв
var EMOJI_RE = /(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\uFE0F\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*|[\u{1F1E6}-\u{1F1FF}]{2})/gu;
function emojiSafe(line) { return esc(line).replace(EMOJI_RE, '<span style="text-shadow:none">$1</span>'); }
function plateHtml(text, st, w, hgt, sample) {
  var txt = String(text || "").replace(/\s+/g, " ").trim() || (sample ? t("sample") : "");
  if (!txt) return "";
  var fit = fitPlate(txt, st.weight, w, hgt, fontCss(st)), size = fit.size;
  var y = (st.y != null ? st.y : POS_Y[st.pos] || 0.16) * 100;
  var bg = st.bg === "none" ? "transparent" : "rgba(" + PLATE[st.bg] + "," + (st.opacity / 100) + ")";
  var stroke = [0, size * 0.06, size * 0.12][st.outline] || 0;
  measureCtx.font = st.weight + " " + size.toFixed(2) + "px " + fontCss(st);
  var tw = Math.max.apply(null, fit.lines.map(function (l) { return measureCtx.measureText(l).width; }));
  var lh = shapeOf(st, "lh"), padY = size * shapeOf(st, "py");
  var padX = Math.max(0, Math.min(size * shapeOf(st, "px"), (w * 0.98 - tw) / 2));
  var bw = tw + 2 * padX, bh = size * lh * fit.lines.length + 2 * padY;
  return '<div class="plw" style="top:' + y.toFixed(1) + '%"><span class="pl" style="font-size:' + size.toFixed(1) +
    "px;font-family:" + fontCss(st) + ",Inter,sans-serif;line-height:" + lh + ";font-weight:" + st.weight + ";padding:" + padY.toFixed(1) + "px " + padX.toFixed(1) + "px;border-radius:" + (shapeOf(st, "rad") * Math.min(bw, bh) / 2).toFixed(1) +
    "px;background:" + bg + ";color:rgb(" + PLATE[st.color] + ");text-shadow:" + strokeShadow(stroke, contrastRgb(st.color)) + '">' + fit.lines.map(emojiSafe).join("<br>") + "</span></div>";
}

// Превью: широкий кадр (видео фрагмента), поверх — рамка 9:16 там, где она встанет, и плашка.
function imgUrl(c) {
  if (c.mp) return c.mp;
  var u = S.thumbs[thumbKey(c)];
  return u && u !== "x" ? u : "";
}
function srcRatio(c) { return c.src && c.src[0] && c.src[1] ? c.src[0] / c.src[1] : 16 / 9; }
function winFrac(c) { return Math.min(1, (9 / 16) / srcRatio(c)); }          // ширина рамки 9:16 в долях кадра
function trackAt(c, vt) {
  var tr = c.track || [];
  if (!tr.length) return 0.5;
  if (vt <= tr[0][0]) return tr[0][1];
  for (var i = 1; i < tr.length; i++) {
    if (vt <= tr[i][0]) {
      var a = tr[i - 1], b = tr[i], k = (vt - a[0]) / Math.max(0.01, b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * k;
    }
  }
  return tr[tr.length - 1][1];
}
// «Центр внимания» для размытия: планы между сменами кадра (на склейке в треке две точки с одним временем),
// на каждом плане — медиана центра людей; сдвиг такой, чтобы центр был посередине, но край не выходил
function shotsOf(c) {
  if (c._shots && c._shotsOf === c.track) return c._shots;
  var tr = c.track || [], wf = winFrac(c), shots = [], cur = null;
  for (var i = 0; i < tr.length; i++) {
    if (!cur || (i && tr[i][0] - tr[i - 1][0] < 0.03)) { cur = { t: tr[i][0], ps: [] }; shots.push(cur); }
    cur.ps.push(tr[i][1] * (1 - wf) + wf / 2);  // доля рамки 9:16 → центр людей в долях кадра
  }
  shots.forEach(function (sh) { sh.ps.sort(function (a, b) { return a - b; }); sh.p = sh.ps[Math.floor(sh.ps.length / 2)]; });
  c._shots = shots; c._shotsOf = c.track;
  return shots;
}
function bxAt(c, ed, vt) {
  var z = ed.zoom || 1.35;
  if (!ed.bauto || z <= 1 || !(c.track && c.track.length)) return ed.bx == null ? 0.5 : ed.bx;
  var sh = shotsOf(c), cur = sh[0];
  for (var i = 1; i < sh.length; i++) if (vt >= sh[i].t) cur = sh[i];
  return Math.max(0, Math.min(1, (cur.p * z - 0.5) / (z - 1)));
}
function frameX(c, ed, vt) { return ed.auto ? trackAt(c, vt || 0) : ed.frame; }
function stageSize(c, ed, maxW, maxH) {
  if (ed.format === "blur" || ed.format === "split") { var h = maxH; return { w: h * 9 / 16, h: h }; }
  var w = maxW;
  return { w: w, h: w / srcRatio(c) };
}
function overlayHtml(c, ed, box, vt, sample) {
  if (ed.format === "crop") {
    var ww = winFrac(c), x = frameX(c, ed, vt);
    return '<div class="win" id="win" style="width:' + (ww * 100).toFixed(2) + "%;left:" + (x * (1 - ww) * 100).toFixed(2) + '%">' +
      plateHtml(ed.text, ed.style, box.w * ww, box.h, sample) + "</div>";
  }
  return plateHtml(ed.text, ed.style, box.w, box.h, sample);
}
function curVt() {
  var v = document.getElementById("vid");
  return v ? v.currentTime : S.vt || 0;
}
function mediaHtml(c, ed, withVideo) {
  var img = imgUrl(c);
  var still = img ? '<img class="media" src="' + esc(img) + '" alt="">' : '<span class="media ph">' + I.film + "</span>";
  var main = withVideo && c.mv ? '<video id="vid" class="media" playsinline webkit-playsinline preload="metadata" src="' + esc(c.mv) + '"' + (img ? ' poster="' + esc(img) + '"' : "") + "></video>" : still;
  if (ed.format === "split") return splitMediaHtml(c, ed, withVideo, img);
  if (ed.format !== "blur") return main;
  return (img ? '<img class="media blurbg" src="' + esc(img) + '" alt="">' : "") + '<div class="fg" style="' + fgStyle(c, ed) + '">' + main + "</div>";
}
// blur: картинка шириной zoom × ширина кадра; bx — сдвиг (0 — левый край, 1 — правый), как в render.py
function fgStyle(c, ed) {
  var z = ed.zoom || 1.35, bx = bxAt(c, ed, curVt());
  var hp = z * (9 / 16) / srcRatio(c) * 100, left = z > 1 ? -(z - 1) * bx * 100 : (1 - z) * bx * 100;
  return "width:" + (z * 100).toFixed(2) + "%;height:" + hp.toFixed(2) + "%;left:" + left.toFixed(2) + "%;top:" + ((100 - hp) / 2).toFixed(2) + "%";
}
function stageHtml(c, ed, maxW, maxH, main) {
  var box = stageSize(c, ed, maxW, maxH);
  var vt = main ? curVt() : (c.sel[0] + c.sel[1]) / 2 - c.win[0] - (c.pv_off || 0);
  return '<div class="vp' + (main && (ed.format === "blur" || ed.format === "split") ? " drag" : "") + '" ' + (main ? 'id="vp" ' : "") + 'style="width:' + box.w.toFixed(0) + "px;height:" + box.h.toFixed(0) + 'px">' +
    mediaHtml(c, ed, main) + '<div class="ov" ' + (main ? 'id="ov"' : 'id="ovs"') + ">" + overlayHtml(c, ed, box, vt, !main) + "</div>" +
    (main && c.mv ? '<button class="playb" id="playb" aria-label="Play" data-act="play">' + I.play + "</button>" : "") +
    (main && ed.format === "split" ? '<span class="seam" id="seam" style="top:' + (splitOf(c, ed).r * 100).toFixed(2) + '%"></span>' : "") +
    (main && ed.format === "blur" ? '<span class="tag autotag" style="top:10px;bottom:auto;left:10px;right:10px;justify-content:center;text-align:center">' + t("dragHint") + "</span>" : "") +
    (main && ed.format === "crop" && ed.auto ? '<span class="tag autotag">' + I.person + "&nbsp;" + (c.track && c.track.length > 1 ? t("byPeopleLive") : t("byPeopleNote")) + "</span>" : "") +
    "</div>";
}
// высота видео в редакторе: не больше трети экрана, чтобы под закреплённым клипом оставалось место для настроек
function edMaxH() { return Math.round(Math.min(380, Math.max(180, window.innerHeight * 0.37))); }
function stageW() { return Math.min(window.innerWidth - 32, 528); }

// Дорожка звука из превью: громкость кусочками (≈ 0,15 с), считается в телефоне один раз и запоминается
function loadWave(c) {
  if (!c || !c.mv || c.wave || S.pending["wave:" + c.id]) return;
  var saved = loadJSON("wave:" + c.id, null);
  if (saved && saved.v) { c.wave = saved; return; }
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  S.pending["wave:" + c.id] = 1;
  fetch(c.mv).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
    return new Promise(function (ok, bad) { var ac = new AC(); ac.decodeAudioData(buf, function (a) { ok(a); try { ac.close(); } catch (e) {} }, bad); });
  }).then(function (a) {
    var ch = a.getChannelData(0), n = Math.max(40, Math.min(600, Math.round(a.duration / 0.15))), per = Math.floor(ch.length / n), v = [], mx = 0;
    for (var i = 0; i < n; i++) {
      var sum = 0;
      for (var j = i * per; j < (i + 1) * per; j += 4) sum += ch[j] * ch[j];
      var r = Math.sqrt(sum / Math.max(1, per / 4));
      v.push(r); if (r > mx) mx = r;
    }
    c.wave = { d: a.duration, v: v.map(function (x) { return Math.round(Math.sqrt(x / (mx || 1)) * 100) / 100; }) };
    saveJSON("wave:" + c.id, c.wave);
    drawWave();
  }).catch(function () { c.wave = { d: 0, v: [] }; }).then(function () { delete S.pending["wave:" + c.id]; });
}
function drawWave() {
  var cv = document.getElementById("wave"), c = clipById(S.edit), ed = S.ed;
  if (!cv || !c || !ed) return;
  if (!c.wave) { loadWave(c); return; }
  var dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr;
  var x = cv.getContext("2d"); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  var light = document.documentElement.getAttribute("data-mode") === "light";
  var G = light ? "22,163,74" : "57,255,136", R = "255,77,94";
  var v = c.wave.v, n = v.length, off = c.pv_off || 0, span = Math.max(1, c.win[1] - c.win[0]);
  var base = H - 3, top = 3, X = function (T) { return (T - c.win[0]) / span * W; };
  var pts = [];
  for (var i = 0; i < n; i++) pts.push([(off + (i + 0.5) / n * c.wave.d) / span * W, base - v[i] * (base - top)]);
  function mountains(rgb, a) {
    if (!pts.length) return;
    x.beginPath(); x.moveTo(pts[0][0], base);
    x.lineTo(pts[0][0], pts[0][1]);
    for (var k = 1; k < pts.length; k++) {
      var mx = (pts[k - 1][0] + pts[k][0]) / 2, my = (pts[k - 1][1] + pts[k][1]) / 2;
      x.quadraticCurveTo(pts[k - 1][0], pts[k - 1][1], mx, my);
    }
    var last = pts[pts.length - 1];
    x.lineTo(last[0], last[1]); x.lineTo(last[0], base); x.closePath();
    var gr = x.createLinearGradient(0, top, 0, base);
    gr.addColorStop(0, "rgba(" + rgb + "," + (0.95 * a) + ")");
    gr.addColorStop(1, "rgba(" + rgb + "," + (0.25 * a) + ")");
    x.fillStyle = gr;
    x.shadowColor = "rgba(" + rgb + "," + (0.8 * a) + ")"; x.shadowBlur = 8 * a;
    x.fill();
    x.shadowBlur = 0;
  }
  function region(x0, x1, fn) {
    if (x1 <= x0) return;
    x.save(); x.beginPath(); x.rect(x0, 0, x1 - x0, H); x.clip(); fn(); x.restore();
  }
  var xs = X(ed.start), xe = X(ed.end);
  region(0, xs, function () { mountains(G, 0.3); });
  region(xe, W, function () { mountains(G, 0.3); });
  region(xs, xe, function () { mountains(G, 1); });
  edSkips(ed).forEach(function (p) {
    var a = X(p[0]), b = X(p[1]);
    region(a, b, function () { x.clearRect(a, 0, b - a, H); mountains(R, 0.8); });
  });
  // сама неоновая лента
  x.fillStyle = "rgba(" + G + ",1)";
  x.shadowColor = "rgba(" + G + ",.9)"; x.shadowBlur = 10;
  x.fillRect(0, base - 1, W, 2.5);
  x.shadowBlur = 4; x.fillRect(0, base - 1, W, 2.5);
  x.shadowBlur = 0;
}
// Таймер плеера: где сейчас видео внутри клипа / длина клипа (вырезанные паузы не считаются)
function nowT(c) { return c.win[0] + (c.pv_off || 0) + curVt(); }
function clipPos(ed, T) {
  T = Math.max(ed.start, Math.min(ed.end, T));
  return T - ed.start - edSkips(ed).reduce(function (s0, p) { return s0 + Math.max(0, Math.min(p[1], T) - p[0]); }, 0);
}
function tlLabel(c, ed) {
  return mmss(clipPos(ed, nowT(c))) + " / " + mmss(ed.end - ed.start - skipSum(ed));
}
// Ножницы: первое нажатие — начало вырезки, второе — конец; если видео стоит внутри вырезки — вернуть её
function skipAt(ed, T) { return (ed.skipOff ? [] : ed.skips || []).find(function (p) { return T >= p[0] && T < p[1]; }); }
function scissorsHtml(c, ed) {
  var inSk = S.cutA == null && skipAt(ed, nowT(c));
  return I.cut + (S.cutA != null ? " " + t("cutEnd") : inSk ? " " + t("cutUndo") : "");
}
function trimMini(label, val, which) {
  return '<div class="tg"><span>' + label + '<b id="tv-' + which + '">' + mmss(val) + "</b></span>" +
    '<button class="ghost" data-act="trim" data-w="' + which + '" data-d="-1">' + t("earlier") + "</button>" +
    '<button class="ghost" data-act="trim" data-w="' + which + '" data-d="1">' + t("later") + "</button></div>";
}
function trimRow(label, val, which) {
  return '<div class="trim"><span class="t"><span class="lbl">' + label + "</span><b>" + mmss(val) + "</b></span>" +
    '<button class="ghost" data-act="trim" data-w="' + which + '" data-d="-1">' + t("earlier") + "</button>" +
    '<button class="ghost" data-act="trim" data-w="' + which + '" data-d="1">' + t("later") + "</button></div>";
}
function viewEditor() {
  var c = clipById(S.edit);
  if (!c) { S.edit = null; return viewClips(); }
  if (!c.mp) needThumb(c);
  var ed = S.ed, w0 = c.win[0], span = Math.max(1, c.win[1] - c.win[0]);
  var pct = function (v) { return Math.max(0, Math.min(100, (v - w0) / span * 100)).toFixed(2); };
  var extB = Math.max(0, Math.round(w0 - ed.start)), extA = Math.max(0, Math.round(ed.end - c.win[1]));
  var busy = buildJob(c.id);
  var h = '<div class="row edhd"><button class="sq ghost" aria-label="' + t("close") + '" data-act="back">' + I.back + "</button>" +
    '<span class="col"><span class="name">' + t("editor") + '</span><span class="meta">' + esc(c.display) + " · #" + c.n + " · " + ago(c.created) + "</span></span>" + langSwitch() + "</div>";
  // видео, шкала, звук и таймер прилипают к верху экрана: листаешь настройки — клип всё время на виду
  if (!c.vod) return h + '<div class="stage">' + stageHtml(c, ed, stageW(), 360, true) + "</div>" + '<div class="warn">' + t("noVod") + "</div>" + removeClipBtn();
  h += '<div class="edtop"><div class="stage">' + stageHtml(c, ed, stageW(), edMaxH(), true) + "</div>";
  // шкала фрагмента: выбранный кусок, найденный момент, где сейчас видео; нажатие — перемотка
  h += '<div style="display:flex;flex-direction:column;gap:6px"><div class="tl" id="tl" data-act="seek"><span class="mo" style="left:' + pct(c.sel[0]) + "%;width:" + (pct(c.sel[1]) - pct(c.sel[0])).toFixed(2) + '%"></span>' +
    '<span class="sel" id="tlsel" style="left:' + pct(ed.start) + "%;width:" + (pct(ed.end) - pct(ed.start)).toFixed(2) + '%"></span>' +
    '<span class="hd" id="hd-start" style="left:' + pct(ed.start) + '%"></span><span class="hd" id="hd-end" style="left:' + pct(ed.end) + '%"></span>' +
    edSkips(ed).map(function (p) { return '<span class="sk" style="left:' + pct(p[0]) + "%;width:" + (pct(p[1]) - pct(p[0])) + '%"></span>'; }).join("") +
    (S.cutA != null ? '<span class="cutm" style="left:' + pct(S.cutA) + '%"></span>' : "") +
    (c.mv ? '<span class="ph" id="ph"></span>' : "") + '</div>' +
    // дорожка звука: где говорят, а где тишина — чтобы видеть, что вырезать
    (c.mv ? '<canvas id="wave" class="wave" data-act="seek"></canvas>' : "") +
    '<div class="tlx"><span>0:00</span><span class="tt">' +
    (c.mv ? '<button class="stb" aria-label="−0.5 s" data-act="nudge" data-d="-0.5">' + I.back5 + "</button>" : "") +
    '<b id="tllab" style="color:var(--acc)">' + tlLabel(c, ed) + "</b>" +
    (c.mv ? '<button class="stb" aria-label="+0.5 s" data-act="nudge" data-d="0.5">' + I.fwd5 + "</button>" : "") +
    (c.mv ? '<button class="scb' + (S.cutA != null ? " on" : "") + '" id="scb" aria-label="' + t("cutT") + '" data-act="cut">' + scissorsHtml(c, ed) + "</button>" : "") +
    "</span><span>" + mmss(span) + "</span></div></div></div>" +
    '<div style="display:flex;flex-direction:column;gap:6px;margin-top:-6px">' +
    // обрезка: края выделения на шкале тянутся пальцем, а здесь — точно по секунде
    '<div class="trims">' + trimMini(t("start"), ed.start - w0, "start") + trimMini(t("end"), ed.end - w0, "end") + "</div>" +
    (ed.start !== c.sel[0] || ed.end !== c.sel[1] ? '<button class="chip sm" style="align-self:flex-start" data-act="trim-reset">' + t("reset") + "</button>" : "") +
    (extB || extA ? '<span class="meta" style="white-space:normal;line-height:1.4">➕ ' + t("extNote", (extB ? "+" + extB + " " + t("sec") + " " + t("extBefore") : "") + (extB && extA ? ", " : "") + (extA ? "+" + extA + " " + t("extAfter") : "")) + "</span>" : "") +
    "</div>";
  h += aiCard(c);
  // формат и рамка
  h += '<section class="card pad"><h2>' + t("format") + '</h2><div class="seg two">' + [["wide", "16:9", t("fWideS")], ["crop", "9:16", t("fCropS")], ["blur", "9:16", t("fBlurS")], ["split", "9:16", t("fSplitS")]].map(function (f) {
    return '<button class="' + (ed.format === f[0] ? "on" : "") + '" data-act="fmt" data-v="' + f[0] + '">' + f[1] + "<small>" + f[2] + "</small></button>";
  }).join("") + "</div>";
  if (ed.format === "crop") {
    h += '<div class="row" style="gap:10px"><span class="lbl">' + t("frame") + "</span>" +
      '<input id="frame" type="range" min="0" max="100" step="1" value="' + Math.round(ed.frame * 100) + '" style="flex:1;--p:' + Math.round(ed.frame * 100) + '%"' + (ed.auto ? " disabled" : "") + ">" +
      '<button class="chip' + (ed.auto ? " on" : "") + '" style="height:36px;display:flex;align-items:center;gap:6px;padding:0 12px" data-act="auto-frame">' + I.person + t("byPeople") + "</button></div>";
  }
  if (ed.format === "split") {
    var camBusy = S.pending["cam:" + c.id];
    var camMsg = c.cam_ai ? t("splitAiFound") : c.cam ? t("splitFound") : c.cam_ai === null ? t("splitAiNone") : t("splitNoCam");
    h += camBusy ? '<div class="aiwait"><span class="spin"></span>' + t("camWait") + "</div>"
      : '<span class="meta" style="white-space:normal;line-height:1.4">' + camMsg + " " + t("splitHint") + "</span>";
    h += '<div class="row" style="gap:8px">' + (S.aiOn && c.pp ? '<button class="btn ghost" style="flex:1;height:40px;font-size:13px" data-act="cam-find"' + (camBusy ? " disabled" : "") + ">" + I.spark + t("camFind") + "</button>" : "") +
      '<button class="btn ghost" style="flex:1;height:40px;font-size:13px" data-act="split-reset">' + t("splitReset") + "</button></div>" +
      // временно: цифры рамок — по скриншоту видно, где ломается
      '<span class="meta" id="spdbg" style="white-space:normal;font-size:10px;opacity:.6;font-family:ui-monospace,monospace"></span>';
  }
  if (ed.format === "blur") {
    var zp = Math.round(ed.zoom * 100), bp = Math.round(ed.bx * 100);
    h += '<div class="row" style="gap:10px"><span class="lbl" style="min-width:74px">' + t("size") + ' <b id="zoomv">' + zp + "%</b></span>" +
      '<input id="zoom" type="range" min="50" max="300" step="5" value="' + zp + '" style="flex:1;--p:' + ((zp - 50) / 250 * 100).toFixed(0) + '%"></div>' +
      '<div class="row" style="gap:10px"><span class="lbl" style="min-width:74px">' + t("shift") + "</span>" +
      '<input id="bx" type="range" min="0" max="100" step="1" value="' + bp + '" style="flex:1;--p:' + bp + '%">' +
      '<button class="chip" style="height:36px;padding:0 12px" data-act="blur-reset">' + t("center") + "</button></div>" +
      '<button class="chip sm' + (ed.bauto ? " on" : "") + '" style="align-self:flex-start" data-act="bauto">' + t("bauto") + "</button>" +
      (ed.bauto ? '<span class="meta" style="white-space:normal;line-height:1.4">' + (ed.zoom > 1 ? t("bautoHint") : t("bautoZoom")) + "</span>" : "");
  }
  h += "</section>";
  // текст
  h += '<section class="card pad"><div class="row" style="justify-content:space-between"><h2>' + t("text") + ' <span id="pcount" class="lbl" style="font-weight:400">· ' + ed.text.length + "/70</span></h2>" +
    '<button class="chip" style="height:36px;display:flex;align-items:center;gap:6px;padding:0 12px" data-act="style">' + I.brush + t("style") + "</button></div>" +
    '<div class="txt"><input id="ptext" maxlength="70" value="' + esc(ed.text) + '" placeholder="' + esc(t("textPh")) + '" enterkeyhint="done">' +
    (c.quote ? '<button class="chip" style="height:36px;display:flex;align-items:center;gap:4px;padding:0 10px" aria-label="' + t("quote") + '" data-act="quote">' + I.quote + "</button>" : "") +
    // ✨ — ИИ предложит 3 варианта текста по содержимому выбранного куска
    (S.aiOn ? '<button class="aitb' + (S.pending["tt:" + c.id] ? " busy" : "") + '" aria-label="' + t("ttBtn") + '" data-act="ai-text"' + (S.pending["tt:" + c.id] ? " disabled" : "") + ">" + I.spark + "</button>" : "") +
    "</div>" + ttHtml(c, ed) + "</section>";
  h += '<button class="btn ' + (busy ? "ok" : "pri") + '" style="height:54px;border-radius:16px;font-size:16px" data-act="build"' + (busy ? " disabled" : "") + ">" +
    I.wand + (busy ? t("building") : c.built ? t("buildAgain") : t("build")) + "</button>";
  return h + removeClipBtn();
}
function removeClipBtn() {
  return '<button class="btn" style="height:44px;border-radius:14px;border:1px solid rgba(255,77,94,.22);background:none;color:#ff8a96;font-size:14px" data-act="clip-remove">' +
    (S.confirmClipDel ? t("removeClipAgain") : t("removeClip")) + "</button>";
}
// Перерисовать только то, что поверх видео (видео не трогаем — не сбивается воспроизведение).
function refreshPreview() {
  var c = clipById(S.edit);
  if (!c || !S.ed) return;
  var vp = document.getElementById("vp"), ov = document.getElementById("ov"), ovs = document.getElementById("ovs");
  if (vp && ov) ov.innerHTML = overlayHtml(c, S.ed, { w: vp.offsetWidth, h: vp.offsetHeight }, curVt());
  if (ovs) ovs.innerHTML = overlayHtml(c, S.ed, { w: ovs.parentNode.offsetWidth, h: ovs.parentNode.offsetHeight }, 0, true);
}

// Плеер: играет выбранный кусок по кругу, рамка «По людям» едет за людьми, на шкале — где сейчас видео.
function syncPlayer() {
  var v = document.getElementById("vid"), c = clipById(S.edit), ed = S.ed;
  if (!v || !c || !ed) return;
  var off = c.pv_off || 0, w0 = c.win[0], span = Math.max(1, c.win[1] - c.win[0]);
  var wt = off + v.currentTime;
  if (!v.paused && wt >= ed.end - w0) { v.pause(); v.currentTime = Math.max(0, ed.start - w0 - off); }
  else if (!v.paused) {
    // вырезанную паузу превью перепрыгивает — как будет в готовом клипе
    var sk = edSkips(ed).find(function (p) { return w0 + wt >= p[0] && w0 + wt < p[1] - 0.05; });
    if (sk) v.currentTime = sk[1] - w0 - off;
  }
  var ph = document.getElementById("ph");
  if (ph) ph.style.left = Math.max(0, Math.min(100, wt / span * 100)).toFixed(2) + "%";
  var win = document.getElementById("win");
  if (win && ed.format === "crop" && ed.auto) win.style.left = (trackAt(c, v.currentTime) * (1 - winFrac(c)) * 100).toFixed(2) + "%";
  var pb = document.getElementById("playb");
  if (pb) pb.innerHTML = v.paused ? I.play : I.pause;
  if (ed.format === "split") drawSplit();
  if (ed.format === "blur" && ed.bauto) refreshFg();
  var lab = document.getElementById("tllab"); if (lab) lab.textContent = tlLabel(c, ed);
  var sb = document.getElementById("scb"); if (sb) { var hh = scissorsHtml(c, ed); if (sb.innerHTML !== hh) sb.innerHTML = hh; }
}
var playerLoop = 0;
function loopPlayer() {
  cancelAnimationFrame(playerLoop);
  var tick = function () {
    syncPlayer();
    var v = document.getElementById("vid");
    if (v && !v.paused) playerLoop = requestAnimationFrame(tick);
  };
  tick();
}
function seekTo(windowRel) {
  var v = document.getElementById("vid"), c = clipById(S.edit);
  if (!v || !c) return;
  var vt = Math.max(0, windowRel - (c.pv_off || 0));
  if (v.duration) vt = Math.min(vt, v.duration - 0.05);
  try { v.currentTime = vt; } catch (e) {}
  setTimeout(syncPlayer, 60);
}
function togglePlay() {
  var v = document.getElementById("vid"), c = clipById(S.edit), ed = S.ed;
  if (!v || !c) return;
  if (v.paused) {
    var wt = (c.pv_off || 0) + v.currentTime;
    if (wt < ed.start - c.win[0] - 0.3 || wt >= ed.end - c.win[0] - 0.2) seekTo(ed.start - c.win[0]);
    var p = v.play();
    if (p && p.catch) p.catch(function () {});
  } else v.pause();
  loopPlayer();
}
function bindPlayer() {
  var v = document.getElementById("vid");
  if (!v || v.dataset.bound) return;
  v.dataset.bound = "1";
  ["play", "pause", "seeked", "loadedmetadata", "loadeddata"].forEach(function (ev) { v.addEventListener(ev, loopPlayer); });
  v.addEventListener("loadedmetadata", function () {
    var c = clipById(S.edit);
    if (c && S.ed && v.currentTime < 0.01) seekTo(S.ed.start - c.win[0]);
  });
}

// ---------------------------------------------------------------------------
// Сейчас

function stepsHtml(j) {
  var steps = j.steps && j.steps.length ? j.steps : [{ name: t("waitMachine"), detail: t("waitDetail"), state: "active" }];
  return steps.map(function (s) {
    return '<div class="step"><span class="dot ' + s.state + '">' + (s.state === "done" ? I.check : "") + "</span>" +
      '<span class="col" style="gap:3px"><span style="font-size:15px;font-weight:500;color:' + (s.state === "wait" ? "var(--mute)" : "var(--ink)") + '">' + esc(s.name) + "</span>" +
      (s.detail ? '<span style="font-size:13px;color:var(--mute)">' + esc(s.detail) + "</span>" : "") +
      (s.state === "active" && s.pct ? '<span class="bar"><b style="width:' + s.pct + '%"></b></span>' : "") + "</span></div>";
  }).join("");
}
function jobKind(j) {
  var w = j.mode === "top" ? t("kindTop", j.n) : j.mode === "build" ? t("kindBuild", j.format || "crop") :
    j.raw ? t("kindRaw", j.n) : t("kindCut", j.n);
  return w + " · " + (t("trig")[j.trigger] || "");
}
function viewNow() {
  var act = activeJobs();
  var h = pageHead(t("nowTitle"), t("nextCheck") + nextCheck()) +
    '<div class="stats">' + [[S.stats.runs || 0, t("runsToday")], [S.stats.clips || 0, t("clipsToday")], [act.length, t("inWork")]].map(function (x) {
      return '<div class="card stat"><b>' + x[0] + "</b><span>" + x[1] + "</span></div>";
    }).join("") + "</div>";
  if (!act.length) h += '<div class="card empty">' + t("idle") + "<br>" + t("idle2") + "</div>";
  act.forEach(function (j) {
    h += '<section class="hero"><div class="row">' + av(j.avatar, j.display, 42, "rgba(var(--q),.55)") + "</span>" +
      '<span class="col"><span class="name">' + esc(j.display) + '</span><span class="meta" style="color:var(--soft)">' + esc(jobKind(j)) + t("goingFor") + ago(j.created) + "</span></span></div>" +
      "<div>" + stepsHtml(j) + "</div>" +
      '<button class="btn ghost" style="height:40px;font-size:14px' + (S.confirmCancel === j.id ? ";color:#ff8a96;border-color:rgba(255,77,94,.4)" : "") + '" data-act="job-cancel" data-id="' + esc(j.id) + '">' +
      I.x + " " + (S.confirmCancel === j.id ? t("cancelAgain") : t("cancelJob")) + "</button></section>";
  });
  var done = S.jobs.filter(function (j) { return act.indexOf(j) < 0; });
  if (done.length) {
    h += '<section style="display:flex;flex-direction:column;gap:8px"><h2>' + t("recent") + '</h2><div class="card list">';
    done.forEach(function (j) {
      var res, col;
      if (j.status === "done") { res = (j.sent || 0) + t("of") + (j.total || 0); col = j.sent && j.sent === j.total ? "#5fd6a0" : "#ffb35c"; }
      else if (j.status === "error") { res = t("error"); col = "#ff8a96"; }
      else if (j.status === "cancelled") { res = t("cancelled"); col = "var(--mute)"; }
      else { res = t("noAnswer"); col = "#ff8a96"; }
      var tag = j.log_url ? "a" : "div";
      h += "<" + tag + ' class="item"' + (j.log_url ? ' href="' + esc(j.log_url) + '" data-act="link"' : "") + ' style="color:var(--ink)">' + av(j.avatar, j.display, 34) + "</span>" +
        '<span class="col"><span style="font-size:15px;font-weight:500">' + esc(j.display) + '</span><span class="meta">' + esc(jobKind(j)) + " · " + hhmm(j.created) + "</span></span>" +
        '<span style="font-size:13px;font-weight:600;color:' + col + ';white-space:nowrap">' + res + "</span></" + tag + ">";
    });
    h += "</div></section>";
  }
  return h;
}

function viewTabs() {
  var n = activeJobs().length;
  var tab = function (id, icon, label, extra) {
    return '<button class="tab' + (S.tab === id ? " on" : "") + '" data-act="tab" data-v="' + id + '">' + icon + label + (extra || "") + "</button>";
  };
  return '<nav class="tabs">' + tab("list", I.people, t("tabStreamers")) + tab("clips", I.film, t("tabClips")) +
    tab("now", I.clock, t("tabNow"), n ? '<span class="badge">' + n + "</span>" : "") + "</nav>";
}

// ---------------------------------------------------------------------------
// Шторки: нарезка, топ, стиль плашки

function sheetClose() {
  return '<button class="sq" style="border:0;border-radius:50%;background:rgba(var(--fg),.06);color:var(--soft)" aria-label="' + t("close") + '" data-act="close">' + I.x + "</button>";
}
function sheetHead(s, title, text) {
  return '<span style="align-self:center;width:38px;height:4px;border-radius:2px;background:rgba(var(--fg),.2)"></span>' +
    '<div class="row">' + av(s.avatar, s.display, 44, "rgba(var(--q),.55)") + "</span>" +
    '<span class="col"><span style="font-size:18px;font-weight:700">' + title + '</span><span class="meta" style="color:var(--soft)">' + esc(s.display) + t("lastStream") + "</span></span>" +
    sheetClose() + "</div>" +
    '<p style="margin:0;font-size:14px;line-height:1.5;color:var(--soft)">' + text + "</p>";
}
function cutLabel() {
  var n = Number(S.runN);
  return n >= 1 && n <= MAX_CUT && n === Math.round(n) ? t("cutN", n) : t("enterNum");
}
// «Обучение ИИ»: образцы-ролики, что ИИ из них понял, свои правила
function learnSheet() {
  var L = S.learn || { refs: [], rules: "", taste: S.taste }, tz = L.taste;
  var box = function (inner) { return '<div style="display:flex;flex-direction:column;gap:8px">' + inner + "</div>"; };
  var h = '<div class="sheet" role="dialog" aria-label="' + t("learnTitle") + '">' +
    '<div class="row"><span class="col"><span style="font-size:18px;font-weight:700">🎓 ' + t("learnTitle") + "</span></span>" + sheetClose() + "</div>" +
    '<p style="margin:0;font-size:14px;line-height:1.5;color:var(--soft)">' + t("learnText") + "</p>" +
    '<div class="row" style="gap:8px"><input id="refurl" type="url" inputmode="url" placeholder="' + t("learnUrl") + '" style="flex:1;min-width:0;height:46px;border-radius:14px;border:1px solid rgba(var(--q),.4);background:rgba(var(--p),.08);color:var(--ink);font:inherit;font-size:15px;padding:0 12px;outline:none">' +
    '<button class="btn pri" style="height:46px;padding:0 16px" data-act="learn-add"' + (S.pending.learn ? " disabled" : "") + ">" + t("learnAdd") + "</button></div>";
  // что понял
  var got;
  if (!tz) got = '<span class="meta">' + t("learnNone") + "</span>";
  else {
    var lays = Object.keys(tz.layouts).map(function (k) { return t("lay_" + k) + " ×" + tz.layouts[k]; }).join(", ");
    got = '<div class="aidone" style="display:flex;flex-direction:column;gap:6px">' +
      "<span>📐 " + esc(lays) + "</span>" +
      (tz.upper ? "<span>🔠 " + t("learnCaps") + "</span>" : "") +
      (tz.hooks.length ? "<span>💬 " + t("learnHooks") + ": " + tz.hooks.slice(0, 3).map(function (x) { return "«" + esc(x) + "»"; }).join(", ") + "</span>" : "") +
      "</div>" +
      (tz.plate ? '<button class="btn ghost" style="height:42px;font-size:13.5px" data-act="learn-style">' + t("learnStyle") + "</button>" : "");
  }
  h += box('<span class="lbl">' + t("learnGot") + "</span>" + got);
  h += box('<span class="lbl">' + t("learnRules") + "</span>" +
    '<textarea id="rules" rows="3" maxlength="600" placeholder="' + t("learnRulesPh") + '" style="width:100%;border-radius:14px;border:1px solid rgba(var(--fg),.14);background:rgba(var(--fg),.04);color:var(--ink);font:inherit;font-size:14.5px;padding:10px 12px;resize:vertical;outline:none">' + esc(L.rules || "") + "</textarea>" +
    '<button class="btn ghost" style="height:42px" data-act="learn-rules">' + t("learnSave") + "</button>");
  if (L.refs.length) {
    h += box('<span class="lbl">' + t("learnList") + " · " + L.refs.length + "</span>" + L.refs.map(function (r) {
      var a = r.a, st = r.status === "wait" ? '<span class="spin" style="width:14px;height:14px"></span> ' + t("learnWait") : r.status === "error" ? "❌ " + t("learnErr") : "✅";
      return '<div class="card pad" style="gap:6px;padding:12px 14px"><div class="row" style="justify-content:space-between;gap:8px">' +
        '<span class="meta" style="display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + st + " " + (r.url ? esc(r.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)) : "🎬 video") + "</span>" +
        '<span class="row" style="gap:6px;flex:none">' + (r.status === "error" && (r.url || r.file_id) ? '<button class="chip sm" data-act="learn-retry" data-v="' + esc(r.id) + '">↻ ' + t("learnRetry") + "</button>" : "") +
        '<button class="chip sm" aria-label="✕" data-act="learn-del" data-v="' + esc(r.id) + '">✕</button></span></div>' +
        (r.status === "error" && r.error ? '<span class="meta" style="white-space:normal">' + esc(r.error) + "</span>" : "") +
        (a ? '<span style="font-size:13.5px;line-height:1.4">' + esc(a.summary) + "</span>" +
          '<span class="meta" style="white-space:normal">' + esc([t("lay_" + a.layout), a.length ? a.length + " " + t("sec") : "", a.hook ? "«" + a.hook + "»" : ""].filter(Boolean).join(" · ")) + "</span>" : "") +
        "</div>";
    }).join(""));
  }
  return h + "</div>";
}
function loadLearn() {
  return api("learn", {}).then(function (d) {
    S.learn = d; S.taste = d.taste;
    if (S.sheetKind === "learn" && S.sheet && !typing()) redrawSheet();
    clearTimeout(S.learnTimer);
    if (S.sheet && S.sheetKind === "learn" && d.refs.some(function (r) { return r.status === "wait"; })) S.learnTimer = setTimeout(loadLearn, 6000);
  }).catch(fail);
}
// «вкус» → стиль плашки редактора (и по умолчанию для новых клипов)
function styleFromTaste(tz) {
  var st = {};
  st.bg = { white: "white", black: "black", color: "purple", none: "none" }[tz.plate] || "white";
  st.color = { white: "white", black: "black", yellow: "yellow" }[tz.text_color] || (st.bg === "white" ? "black" : "white");
  if (st.bg === st.color) st.color = st.bg === "white" ? "black" : "white";
  st.outline = { none: 0, thin: 1, thick: 2 }[tz.outline] || 0;
  st.pos = tz.position || "top";
  st.y = tz.title_y > 0.03 ? Math.round(tz.title_y * 100) / 100 : POS_Y[st.pos];
  if (st.bg === "none" && !st.outline) st.outline = 1;  // без плашки и без обводки текст не читается
  return st;
}
function styleSheet() {
  var c = clipById(S.edit), st = S.ed.style;
  var opt = function (label, inner) { return '<div style="display:flex;flex-direction:column;gap:8px"><span class="lbl">' + label + "</span>" + inner + "</div>"; };
  var seg = function (field, items, cls) {
    return '<div class="seg ' + (cls || "") + '">' + items.map(function (it) {
      return '<button class="' + (String(st[field]) === String(it[0]) ? "on" : "") + '" data-act="st" data-f="' + field + '" data-v="' + it[0] + '"' + (it[2] ? ' style="' + it[2] + '"' : "") + ">" + it[1] + "</button>";
    }).join("") + "</div>";
  };
  var sw = function (field, names, withNone) {
    return '<div class="sws">' + names.map(function (n) {
      return '<button class="sw' + (st[field] === n ? " on" : "") + '" aria-label="' + n + '" data-act="st" data-f="' + field + '" data-v="' + n + '" style="background:rgb(' + PLATE[n] + ')"></button>';
    }).join("") + (withNone ? '<button class="sw' + (st[field] === "none" ? " on" : "") + '" aria-label="' + t("none") + '" data-act="st" data-f="' + field + '" data-v="none" style="background:rgba(var(--fg),.04)">' + I.none + "</button>" : "") + "</div>";
  };
  var presets = '<div class="chips">' + PRESETS.map(function (p, i) {
    var s = Object.assign({}, st, p[1]);
    var on = Object.keys(p[1]).every(function (k) { return k === "opacity" && s.bg === "none" || st[k] === p[1][k]; });
    var bg = s.bg === "none" ? "transparent" : "rgba(" + PLATE[s.bg] + "," + s.opacity / 100 + ")";
    return '<button class="pre' + (on ? " on" : "") + '" style="flex:none;padding:0 12px" data-act="preset" data-v="' + i + '"><span style="font-family:' + fontCss(s) + ',sans-serif;font-size:13px;font-weight:' + s.weight +
      ";padding:4px 8px;border-radius:6px;background:" + bg + ";color:rgb(" + PLATE[s.color] + ");text-shadow:" + strokeShadow([0, .8, 1.5][s.outline], contrastRgb(s.color)) + ';white-space:nowrap">' + t(p[0]) + "</span></button>";
  }).join("") + "</div>";
  return '<div class="sheet" role="dialog" aria-label="' + t("styleTitle") + '">' +
    '<div class="row"><span class="col"><span style="font-size:18px;font-weight:700">' + t("styleTitle") + "</span></span>" + sheetClose() + "</div>" +
    '<div class="spv">' + stageHtml(c, S.ed, Math.min(window.innerWidth - 32, 356), 220, false) + "</div>" +
    opt(t("presets"), presets) +
    opt(t("plate"), sw("bg", ["white", "black", "purple", "yellow", "red"], true)) +
    opt(t("opacity") + ' · <b id="opv">' + st.opacity + "%</b>", '<input id="opacity" type="range" min="0" max="100" step="5" value="' + st.opacity + '" style="--p:' + st.opacity + '%"' + (st.bg === "none" ? " disabled" : "") + ">") +
    opt(t("textColor"), sw("color", ["white", "black", "yellow", "purple", "red"])) +
    opt(t("font"), seg("font", [["tiktok", '<span style="font:700 15px ' + FONT_CSS.tiktok + ',sans-serif">TikTok Sans</span>'],
      ["montserrat", '<span style="font:700 15px Montserrat,sans-serif">Montserrat</span>']])) +
    opt(t("weight"), seg("weight", [[500, '<span style="font:500 17px ' + fontCss(st) + ',sans-serif">Aa</span><small>' + t("wN") + "</small>"],
      [700, '<span style="font:700 17px ' + fontCss(st) + ',sans-serif">Aa</span><small>' + t("wB") + "</small>"],
      [900, '<span style="font:900 17px ' + fontCss(st) + ',sans-serif">Aa</span><small>' + t("wX") + "</small>"]], "two")) +
    opt(t("outline"), seg("outline", [[0, t("o0")], [1, t("o1")], [2, t("o2")]])) +
    opt(t("position") + ' · <b id="posv">' + Math.round(st.y * 100) + "%</b>", seg("pos", [["top", t("pTop")], ["middle", t("pMid")], ["bottom", t("pBot")]]) +
      '<input id="posy" type="range" min="5" max="95" step="1" value="' + Math.round(st.y * 100) + '" style="--p:' + ((st.y * 100 - 5) / 90 * 100).toFixed(0) + '%">') +
    '<div style="display:flex;flex-direction:column;gap:12px"><div class="row" style="justify-content:space-between"><span class="lbl">' + t("shape") + "</span>" +
      '<button class="chip sm" data-act="shape-reset">' + t("reset") + "</button></div>" +
      shapeRow("px", t("shW")) + shapeRow("py", t("shH")) + shapeRow("rad", t("shR")) + shapeRow("lh", t("shL")) + "</div>" +
    '<button class="btn pri" style="height:50px;border-radius:16px" data-act="close">' + t("done") + "</button></div>";
}
// ползунок формы плашки: длина и высота — в % от обычной, закругление — 0–100 %, интервал — множитель
function shapeLabel(k, v) {
  if (k === "rad") return Math.round(v * 100) + "%";
  if (k === "lh") return "×" + v.toFixed(2);
  return Math.round(v / SHAPE[k][2] * 100) + "%";
}
function shapePct(k, v) { return ((v - SHAPE[k][0]) / (SHAPE[k][1] - SHAPE[k][0]) * 100).toFixed(1); }
function shapeRow(k, label) {
  var v = shapeOf(S.ed.style, k), p = shapePct(k, v);
  return '<div class="row" style="gap:10px"><span class="lbl" style="min-width:118px">' + label + ' <b id="shv-' + k + '">' + shapeLabel(k, v) + "</b></span>" +
    '<input id="sh-' + k + '" data-shape="' + k + '" type="range" min="0" max="100" step="0.5" value="' + p + '" style="flex:1;--p:' + p + '%"></div>';
}
// перерисовать открытое окно, не сбивая прокрутку (окна и строки готовых стилей)
function redrawSheet() {
  var sh = layer.querySelector(".sheet"), ch = layer.querySelector(".sheet .chips");
  var top = sh ? sh.scrollTop : 0, left = ch ? ch.scrollLeft : 0;
  layer.innerHTML = viewSheet();
  sh = layer.querySelector(".sheet"); ch = layer.querySelector(".sheet .chips");
  if (sh) sh.scrollTop = top;
  if (ch) ch.scrollLeft = left;
}
function viewSheet() {
  if (!S.sheet) return "";
  var anim = S.sheetAnim ? " anim" : "";
  S.sheetAnim = false;
  var h = '<div class="shade' + anim + '"><button style="flex:1;min-height:40px;background:none;border:0" aria-label="' + t("close") + '" data-act="close"></button>';
  if (S.sheetKind === "style") return S.ed && clipById(S.edit) ? h + styleSheet() + "</div>" : "";
  if (S.sheetKind === "learn") return h + learnSheet() + "</div>";
  var s = byLogin(S.sheet);
  if (!s) return "";
  if (S.sheetKind === "run") {
    return h + '<div class="sheet" role="dialog" aria-label="' + t("cutTitle") + '">' +
      sheetHead(s, t("cutTitle"), t("cutText")) +
      '<label for="cutn" style="font-size:13px;color:var(--mute);margin-bottom:-8px">' + t("howMany") + "</label>" +
      '<div class="row" style="gap:8px"><button class="sq ghost" style="width:56px;height:56px;border-radius:16px" aria-label="' + t("less") + '" data-act="cut-step" data-d="-1">' + I.minus + "</button>" +
      '<input id="cutn" type="number" inputmode="numeric" pattern="[0-9]*" min="1" max="' + MAX_CUT + '" value="' + esc(S.runN) + '" style="flex:1;height:56px;border-radius:16px;border:1px solid rgba(var(--q),.55);background:rgba(var(--p),.1);color:var(--ink);font:inherit;font-size:26px;font-weight:700;text-align:center;outline:none;font-variant-numeric:tabular-nums;box-shadow:0 0 20px rgba(var(--p),.2)">' +
      '<button class="sq ghost" style="width:56px;height:56px;border-radius:16px" aria-label="' + t("more") + '" data-act="cut-step" data-d="1">' + I.plus + "</button></div>" +
      '<button id="cutgo" class="btn pri" style="height:52px;border-radius:16px;font-size:16px" data-act="cut-go">' + I.play + cutLabel() + "</button></div></div>";
  }
  return h + '<div class="sheet" role="dialog" aria-label="' + t("topTitle") + '">' +
    sheetHead(s, t("topTitle"), t("topText")) +
    '<div class="nums" role="radiogroup">' + [3, 5, 7, 10].map(function (n) {
      return '<button class="num' + (S.topN === n ? " on" : "") + '" role="radio" aria-checked="' + (S.topN === n) + '" data-act="n" data-v="' + n + '"><b>' + n + "</b><span>" + W(n) + "</span></button>";
    }).join("") + "</div>" +
    '<button class="btn pri" style="height:52px;border-radius:16px;font-size:16px" data-act="top-go">' + I.rank + t("sendTop", S.topN) + "</button></div></div>";
}

// ---------------------------------------------------------------------------
// Отрисовка и данные

function render() {
  var y = window.scrollY;
  var oldVid = document.getElementById("vid");
  var body = S.tab === "now" ? viewNow() : S.tab === "clips" ? (S.edit ? viewEditor() : viewClips()) : S.open ? viewStreamer() : viewList();
  if (oldVid) S.vt = oldVid.currentTime;
  root.innerHTML = '<main class="page">' + body + "</main>" + viewTabs();
  var newVid = document.getElementById("vid");
  if (oldVid && newVid && oldVid.getAttribute("src") === newVid.getAttribute("src")) {
    oldVid.className = newVid.className;
    newVid.parentNode.replaceChild(oldVid, newVid);  // то же видео — не перезагружаем, позиция и звук сохраняются
  } else if (oldVid) oldVid.pause();
  bindPlayer(); syncPlayer(); drawWave();
  redrawSheet();
  if (S.tab === "list" && !S.open) viewResults();
  window.scrollTo(0, y);
  document.documentElement.lang = LANG;
  if (tg && tg.BackButton) {
    if ((S.open && S.tab === "list") || (S.edit && S.tab === "clips")) tg.BackButton.show(); else tg.BackButton.hide();
  }
}
function typing() {
  var a = document.activeElement;
  return a && (a.id === "q" || a.id === "ptext" || a.id === "cutn" || a.id === "refurl" || a.id === "rules");
}

function load() {
  return api("state").then(function (d) {
    S.streamers = d.streamers; S.jobs = d.jobs; S.stats = d.stats; S.loading = false; S.error = ""; S.aiOn = !!d.ai; S.taste = d.taste || null;
    if (d.lang && d.lang !== LANG) { LANG = d.lang; try { localStorage.setItem("uiLang", LANG); } catch (e) {} }
    render();
  }).catch(function (e) { S.loading = false; S.error = e.message; render(); });
}
function loadClips() {
  return api("clips").then(function (d) {
    var gone = S.delPending ? S.delPending.ids : [];
    S.clips = d.clips.filter(function (c) { return gone.indexOf(c.id) < 0; });
    if (!typing()) render();
  }).catch(function (e) { if (!S.clips) { S.clips = []; render(); } fail(e); });
}
function poll() {
  api("jobs").then(function (d) {
    var before = activeJobs().map(function (j) { return j.id; });
    S.jobs = d.jobs; S.stats = d.stats;
    var now = activeJobs().map(function (j) { return j.id; });
    var finished = before.some(function (id) { return now.indexOf(id) < 0; });
    if (finished) { haptic("ok"); if (S.clips) loadClips(); }
    if (!typing() && !S.sheet) render();
  }).catch(function () {});
}
var pollTimer;
function schedule() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(function () {
    if (!document.hidden) poll();
    schedule();
  }, S.tab === "now" || activeJobs().length ? 5000 : 30000);
}

var saveTimer;
function saveSettings(s) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    api("update", { login: s.login, settings: s.settings }).then(function (d) { s.settings = d.settings; }).catch(fail);
  }, 600);
}
function openStreamer(login) {
  S.open = login; S.confirmDel = false;
  render();
  window.scrollTo(0, 0);
  if (!S.history[login]) {
    api("history?login=" + encodeURIComponent(login)).then(function (d) { S.history[login] = d.videos; render(); })
      .catch(function () { S.history[login] = []; render(); });
  }
}
function back() {
  if (S.sheet) { S.sheet = null; render(); return; }
  if (S.tab === "clips" && S.edit) { saveEd(); S.edit = null; render(); return; }
  S.open = null; render();
}
function startRun(login, mode, n) {
  var key = login + mode;
  if (S.pending[key]) return;
  S.pending[key] = 1;
  haptic();
  api("run", { login: login, mode: mode, n: n }).then(function (d) {
    S.jobs = [d.job].concat(S.jobs);
    S.stats.runs = (S.stats.runs || 0) + 1;
    toast(mode === "top" ? t("startedTop", n) : t("startedCut", n));
    render(); schedule();
  }).catch(fail).then(function () { delete S.pending[key]; });
}
// ---------------------------------------------------------------------------
// ИИ-монтажёр (Gemini): смотрит превью, предлагает обрезку, заголовки, формат и место плашки
function aiCard(c) {
  if (!S.aiOn) return '<section class="card pad aic"><h2>' + I.spark + t("aiTitle") + '</h2><span class="meta">' + t("aiOff") + "</span></section>";
  var a = c.ai, busy = S.pending["ai:" + c.id], ed = S.ed;
  var nRef = S.taste ? S.taste.n : 0;
  var h = '<section class="card pad aic"><div class="row" style="justify-content:space-between;gap:6px"><h2>' + I.spark + t("aiTitle") + "</h2>" +
    '<span class="row" style="gap:6px"><button class="chip sm" data-act="learn">🎓 ' + t("learnChip") + (nRef ? " · " + nRef : "") + "</button>" +
    (a && !busy ? '<button class="chip sm" data-act="ai" data-v="refresh">' + t("aiMore") + "</button>" : "") + "</span></div>";
  if (busy) return h + '<div class="aiwait"><span class="spin"></span>' + (busy === "auto" ? t("aiAutoWait") : t("aiWait")) + "</div></section>";
  if (!a) {
    // кнопка поменьше, а что она делает — по «i» рядом
    return h + '<div class="row" style="gap:8px;justify-content:center"><button class="btn pri" style="height:38px;padding:0 16px;font-size:14px;border-radius:11px" data-act="ai-auto">' + I.wand + t("aiAuto") + "</button>" +
      '<button class="infob' + (S.aiInfo ? " on" : "") + '" aria-label="info" data-act="ai-info">i</button></div>' +
      (S.aiInfo ? '<span class="meta" style="white-space:normal;line-height:1.45">' + t("aiHint") + "</span>" : "") + "</section>";
  }
  var fmt = { crop: t("fCropS"), blur: t("fBlurS"), wide: t("fWideS"), split: t("fSplitS") }[a.format];
  var done = S.aiDone && S.aiDone.id === c.id ? S.aiDone : null;
  if (done) h += '<div class="aidone"><b>✅ ' + t("aiDid") + "</b> " + (done.changes.length ? done.changes.join(" · ") : t("aiSame")) + "</div>" +
    '<span class="meta" style="white-space:normal;line-height:1.4">👀 ' + t("aiCheck") + "</span>";
  h += (a.what ? '<span style="font-size:14px;line-height:1.4">' + esc(a.what) + "</span>" : "") +
    '<span class="meta">✂️ ' + mmss(a.start - c.win[0]) + " – " + mmss(a.end - c.win[0]) + " · " + Math.round(a.end - a.start) + " " + t("sec") +
    " · " + (a.format === "wide" ? "16:9" : "9:16") + " " + fmt + (a.why ? " · " + esc(a.why) : "") + "</span>" +
    pauseLine(a, ed) +
    '<div class="aitl">' + a.titles.map(function (tt, i) {
      return '<button class="aiti' + (ed.text === tt ? " on" : "") + '" data-act="ai-title" data-v="' + i + '">' + esc(tt) + "</button>";
    }).join("") + "</div>" +
    '<div class="row" style="gap:8px">' + (S.aiUndo && S.aiUndo.id === c.id ? '<button class="btn ghost" style="flex:1;height:46px" data-act="ai-undo">' + t("aiUndo") + "</button>"
      : '<button class="btn ghost" style="flex:1;height:46px" data-act="ai-apply">' + t("aiApply") + "</button>") +
    (c.vod ? '<button class="btn pri" style="flex:1;height:46px" data-act="build"' + (buildJob(c.id) || S.pending.build ? " disabled" : "") + ">" +
      (buildJob(c.id) ? t("building") : t("build")) + "</button>" : "") + "</div>";
  return h + (a.video ? "" : '<span class="meta">' + t("aiNoVideo") + "</span>") + "</section>";
}
// что ИИ сделал с паузами: сколько вырезал, сколько оставил и почему; кнопка «Оставить / Убирать паузы»
function pauseLine(a, ed) {
  var n = (a.skips || []).length, kept = a.kept || 0;
  if (!n && !kept) return "";
  var x = (a.skips || []).reduce(function (t0, p) { return t0 + p[1] - p[0]; }, 0);
  var txt = "🔇 " + (n ? t("aiPauses", n, x.toFixed(1)) : "") + (n && kept ? " · " : "") + (kept ? t("aiKept", kept) : "") +
    (a.pause_note ? " — " + esc(a.pause_note) : "");
  return '<span class="meta" style="white-space:normal;line-height:1.4">' + txt + "</span>" +
    (n ? '<button class="chip sm" style="align-self:flex-start" data-act="ai-skips">' + (ed.skipOff ? t("skipOn") : t("skipOff")) + "</button>" +
      (ed.skipOff ? '<span class="meta">' + t("skipOffNote") + "</span>" : "") : "");
}
// применить идею: обрезка внутри фрагмента, формат, место плашки и первый заголовок (если текст ещё пустой или от ИИ)
function applyIdea(c, a, force) {
  var ed = S.ed;
  // кусок внутри сырого фрагмента: начало — сразу с действия, конец — после фразы
  ed.start = Math.max(c.win[0], Math.min(c.win[1] - 3, a.start));
  ed.end = Math.min(c.win[1], Math.max(ed.start + 3, a.end));
  ed.skips = (a.skips || []).slice(); ed.skipOff = false;  // паузы, которые ИИ решил вырезать
  ed.format = a.format;
  if (a.format === "crop") ed.auto = true;
  if (a.format === "blur") { ed.bauto = true; if (!(ed.zoom > 1)) ed.zoom = 1.35; }  // человек посередине на каждом плане
  ed.style.pos = a.pos; ed.style.y = POS_Y[a.pos];
  if (a.format === "split") { ed.split = null; ed.style.y = splitOf(c, ed).r; needCam(c); }  // заголовок на стыке вебки и экрана, как в нарезках
  if (a.titles.length && (force || !ed.text || (c.ai && c.ai.titles.indexOf(ed.text) >= 0))) ed.text = a.titles[0];
  saveEd();
}
// ИИ сразу меняет монтаж (видно в превью), а в карточке — что именно поменялось и «Вернуть как было»
function applyAndShow(c, a, auto) {
  var ed = S.ed, before = JSON.parse(JSON.stringify(ed));
  applyIdea(c, a, true);
  var ch = [];
  if (Math.abs(before.start - ed.start) > 0.2 || Math.abs(before.end - ed.end) > 0.2) ch.push("✂️ " + t("aiCut") + " " + mmss(ed.start - c.win[0]) + "–" + mmss(ed.end - c.win[0]));
  if (before.format !== ed.format) ch.push("📐 " + t("aiFmt") + " " + ({ crop: t("fCropS"), blur: t("fBlurS"), wide: "16:9", split: t("fSplitS") })[ed.format]);
  if (before.text !== ed.text) ch.push("💬 " + t("aiTtl") + " «" + esc(ed.text) + "»");
  if (edSkips(ed).length) ch.push("🔇 " + t("aiPauses", edSkips(ed).length, skipSum(ed).toFixed(1)));
  S.aiUndo = { id: c.id, ed: before };
  S.aiDone = { id: c.id, auto: !!auto, changes: ch };
  S.vt = null;
  render();
  window.scrollTo(0, 0);
  var v = document.getElementById("vid");
  if (v) { try { v.currentTime = Math.max(0, ed.start - c.win[0] - (c.pv_off || 0)); } catch (e) {} }
}
// варианты текста от ✨ (живут, пока открыт этот клип)
function ttHtml(c, ed) {
  if (S.pending["tt:" + c.id]) return '<span class="meta" style="white-space:normal">' + I.spark + " " + t("ttWait") + "</span>";
  var tt = S.tt && S.tt.id === c.id ? S.tt.titles : null;
  if (!tt || !tt.length) return "";
  return '<div class="aitl">' + tt.map(function (x, i) {
    return '<button class="aiti' + (ed.text === x ? " on" : "") + '" data-act="tt-pick" data-v="' + i + '">' + esc(x) + "</button>";
  }).join("") + "</div>";
}
function askTitles(c) {
  var key = "tt:" + c.id, ed = S.ed;
  if (S.pending[key] || !ed) return;
  S.pending[key] = 1;
  haptic(); render();
  api("ai-titles", { id: c.id, start: ed.start, end: ed.end, current: ed.text }).then(function (d) {
    delete S.pending[key];
    if (d.error) throw new Error(d.error);
    S.tt = { id: c.id, titles: d.titles || [] };
    render();
  }).catch(function (e) { delete S.pending[key]; render(); fail(e); });
}

function askAi(c, mode) {
  var key = "ai:" + c.id;
  if (S.pending[key]) return;
  if (mode === "auto" && c.ai) { applyAndShow(c, c.ai); return; }  // готовая идея — показать, собирает пользователь сам
  S.pending[key] = mode || "idea";
  haptic(); render();
  api("ai", { id: c.id, refresh: mode === "refresh" }).then(function (d) {
    c.ai = d.ai;
    delete S.pending[key];
    if (S.edit !== c.id) return;
    applyAndShow(c, d.ai);
  }).catch(function (e) { delete S.pending[key]; render(); fail(e); });
}

function startBuild() {
  var c = clipById(S.edit), ed = S.ed;
  if (!c || S.pending.build) return;
  S.pending.build = 1;
  saveEd();
  haptic();
  api("build", { id: c.id, start: ed.start, end: ed.end, skips: edSkips(ed), format: ed.format, frame: ed.format === "crop" && ed.auto ? "auto" : ed.frame, zoom: ed.zoom, bx: ed.bauto ? bxAt(c, ed, (ed.start - c.win[0]) - (c.pv_off || 0)) : ed.bx, bauto: ed.format === "blur" && !!ed.bauto,
    split: ed.format === "split" ? splitOf(c, ed) : null, text: ed.text, style: ed.style }).then(function (d) {
    S.jobs = [d.job].concat(S.jobs);
    toast(t("buildStarted"));
    render(); schedule();
  }).catch(fail).then(function () { delete S.pending.build; });
}

// ---------------------------------------------------------------------------
// События

var searchTimer, searchSeq = 0;
// blur: картинку двигают пальцем (влево-вправо) и меняют размер щипком
// ---------------------------------------------------------------------------
// «Вебка + экран» (как в render.py / webcam.py): r — доля высоты под вебку,
// cam / game — [x, y, ширина] области в долях кадра; высота области — из её пропорции.
// вебку не знаем — спросим ИИ (один раз на клип)
function needCam(c) { if (!c.cam && c.cam_ai === undefined && S.aiOn && c.pp) findCam(c, false); }
function findCam(c, refresh) {
  var key = "cam:" + c.id;
  if (S.pending[key]) return;
  S.pending[key] = 1; haptic(); render();
  api("cam", { id: c.id, refresh: !!refresh }).then(function (d) {
    var cam = d.cam || null;
    return (cam ? snapCam(c, cam) : Promise.resolve(null)).then(function (snapped) {
      if (snapped) { cam = snapped; api("cam", { id: c.id, set: cam }).catch(function () {}); }
      c.cam_ai = cam;
      if (cam) c.cam = cam;
      delete S.pending[key];
      if (S.edit === c.id && S.ed && S.ed.format === "split" && cam) { S.ed.split = null; S.ed.style.y = splitOf(c, S.ed).r; saveEd(); }
      if (!cam) toast(t("splitAiNone"));
      render();
    });
  }).catch(function (e) { delete S.pending[key]; render(); fail(e); });
}
// подтянуть края рамки ИИ к настоящей границе вебки на кадре (прямые сплошные линии рядом)
function snapCam(c, cam) {
  var url = imgUrl(c);
  if (!url) return Promise.resolve(null);
  return new Promise(function (ok) {
    var im = new Image();
    im.onload = function () {
      try {
        var W = 320, H = Math.max(2, Math.round(W * im.naturalHeight / im.naturalWidth));
        var cv = document.createElement("canvas"); cv.width = W; cv.height = H;
        var x = cv.getContext("2d"); x.drawImage(im, 0, 0, W, H);
        var px = x.getImageData(0, 0, W, H).data;
        // перепад цвета между двумя точками (по самому разному каналу: тёмная вебка рядом с тёмной игрой тоже видна)
        function df(i, j) { i *= 4; j *= 4; return Math.max(Math.abs(px[i] - px[j]), Math.abs(px[i + 1] - px[j + 1]), Math.abs(px[i + 2] - px[j + 2])); }
        var x0 = cam[0] * W, y0 = cam[1] * H, x1 = (cam[0] + cam[2]) * W, y1 = (cam[1] + cam[3]) * H;
        // доля точек вдоль линии с резким перепадом яркости
        function cov(vert, pos, a, b) {
          var n = 0, hit = 0;
          for (var k = Math.round(a); k < Math.round(b); k++) {
            var d = vert ? df(k * W + pos + 1, k * W + pos - 1) : df((pos + 1) * W + k, (pos - 1) * W + k);
            n++; if (d > 22) hit++;
          }
          return n ? hit / n : 0;
        }
        function snap(vert, pos, a, b, lim) {
          var span = Math.round(0.06 * lim), best = pos, bs = 0.7;
          if (pos < 0.02 * lim || pos > 0.98 * lim) return pos;  // у края кадра — край и есть граница
          for (var p = Math.max(1, Math.round(pos) - span); p <= Math.min(lim - 2, Math.round(pos) + span); p++) {
            var sc = cov(vert, p, a, b) - Math.abs(p - pos) / lim;  // при равенстве — ближе к ответу ИИ
            if (sc > bs) { bs = sc; best = p; }
          }
          return best;
        }
        var ix = (x1 - x0) * 0.1, iy = (y1 - y0) * 0.1;
        var nx0 = snap(true, x0, y0 + iy, y1 - iy, W), nx1 = snap(true, x1, y0 + iy, y1 - iy, W);
        var ny0 = snap(false, y0, x0 + ix, x1 - ix, H), ny1 = snap(false, y1, x0 + ix, x1 - ix, H);
        if (nx1 - nx0 < W * 0.05 || ny1 - ny0 < H * 0.05) return ok(null);
        var r = function (v) { return Math.round(v * 10000) / 10000; };
        ok([r(nx0 / W), r(ny0 / H), r((nx1 - nx0) / W), r((ny1 - ny0) / H)]);
      } catch (e) { ok(null); }
    };
    im.onerror = function () { ok(null); };
    im.src = url;
  });
}
// размеры кадра: из записи стрима; если у превью другие пропорции (вертикальный IRL-стрим и т. п.) — берём превью,
// иначе рамки считаются в одном кадре, а рисуются в другом
function srcDims(c) {
  var d = c.src && c.src[0] && c.src[1] ? c.src : [1920, 1080];
  if (c.vd && Math.abs(c.vd[0] / c.vd[1] - d[0] / d[1]) > 0.03) return c.vd;
  return d;
}
// кусок кадра → место на холсте; кусок не выходит за кадр (иначе Safari на iPhone не рисует ничего)
function drawPart(x, src, vw, vh, box, hf, dx, dy, dw, dh) {
  var sx = box[0] * vw, sy = box[1] * vh, sw = box[2] * vw, sh = hf * vh;
  var x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(vw, sx + sw), y1 = Math.min(vh, sy + sh);
  if (x1 - x0 < 1 || y1 - y0 < 1) return;
  x.drawImage(src, x0, y0, x1 - x0, y1 - y0, dx + (x0 - sx) / sw * dw, dy + (y0 - sy) / sh * dh, (x1 - x0) / sw * dw, (y1 - y0) / sh * dh);
}
function regionAspect(r, part) { return 1080 / (1920 * (part === "cam" ? r : 1 - r)); }
// поправить область, чтобы она была внутри кадра; → высота в долях кадра
function fitBox(box, aspect, sw, sh) {
  box[2] = Math.max(0.03, Math.min(1, box[2]));
  var hf = box[2] * sw / aspect / sh;
  if (hf > 1) { hf = 1; box[2] = sh * aspect / sw; }
  box[0] = Math.max(0, Math.min(1 - box[2], box[0]));
  box[1] = Math.max(0, Math.min(1 - hf, box[1]));
  return hf;
}
function defaultSplit(cam, sw, sh) {
  var r = 0.4, camBox = [0, 0, 0.3];
  if (cam) {
    var ca = cam[2] * sw / Math.max(1e-6, cam[3] * sh);
    r = Math.min(0.55, Math.max(0.25, S.taste && S.taste.cam_share > 0.15 ? S.taste.cam_share : 1080 / ca / 1920));  // доля вебки — как в образцах
    var ta = regionAspect(r, "cam");
    if (ca > ta) { var w = cam[3] * sh * ta / sw; camBox = [cam[0] + (cam[2] - w) / 2, cam[1], w]; }
    else { var hh = cam[2] * sw / ta / sh; camBox = [cam[0], cam[1] + (cam[3] - hh) / 2, cam[2]]; }
  }
  var gw = Math.min(1, sh * regionAspect(r, "game") / sw), gx = 0.5 - gw / 2;
  if (cam) {
    if (cam[0] + cam[2] / 2 < 0.5) gx = Math.min(gx + 0.1, Math.max(gx, cam[0] + cam[2]));
    else gx = Math.max(gx - 0.1, Math.min(gx, cam[0] - gw));
    gx = Math.min(1 - gw, Math.max(0, gx));
  }
  return { r: r, cam: camBox, game: [gx, 0, gw] };
}
function splitOf(c, ed) {
  var d = srcDims(c);
  if (!ed.split || !ed.split.cam || !ed.split.game) ed.split = defaultSplit(c.cam, d[0], d[1]);
  fitBox(ed.split.cam, regionAspect(ed.split.r, "cam"), d[0], d[1]);
  fitBox(ed.split.game, regionAspect(ed.split.r, "game"), d[0], d[1]);
  return ed.split;
}
// для окна «Стиль» и пока видео нет: две части из картинки (CSS-фон)
function partStyle(box, hf, url) {
  var bw = (100 / box[2]).toFixed(2), bh = (100 / hf).toFixed(2);
  var px = box[2] >= 1 ? 0 : box[0] / (1 - box[2]) * 100, py = hf >= 1 ? 0 : box[1] / (1 - hf) * 100;
  return (url ? "background-image:url('" + esc(url) + "');" : "") + "background-size:" + bw + "% " + bh + "%;background-position:" + px.toFixed(2) + "% " + py.toFixed(2) + "%";
}
function splitMediaHtml(c, ed, withVideo, img) {
  var sp = splitOf(c, ed), d = srcDims(c);
  if (withVideo && c.mv) {
    return '<video id="vid" class="media hidv" playsinline webkit-playsinline preload="auto" src="' + esc(c.mv) + '"></video><canvas id="cv" class="media"></canvas>';
  }
  var hc = fitBox(sp.cam.slice(), regionAspect(sp.r, "cam"), d[0], d[1]), hg = fitBox(sp.game.slice(), regionAspect(sp.r, "game"), d[0], d[1]);
  return '<div class="split-part" style="top:0;height:' + (sp.r * 100).toFixed(2) + "%;" + partStyle(sp.cam, hc, img) + '"></div>' +
    '<div class="split-part" style="bottom:0;height:' + ((1 - sp.r) * 100).toFixed(2) + "%;" + partStyle(sp.game, hg, img) + '"></div>';
}
var posterImgs = {};
function drawSplit() {
  var cv = document.getElementById("cv"), c = clipById(S.edit), ed = S.ed;
  if (!cv || !c || !ed || ed.format !== "split") return;
  var v = document.getElementById("vid"), src = null, vw = 0, vh = 0;
  if (v && v.readyState >= 2 && v.videoWidth) {
    src = v; vw = v.videoWidth; vh = v.videoHeight;
    if (!c.vd || c.vd[0] !== vw || c.vd[1] !== vh) { var was = srcDims(c); c.vd = [vw, vh]; var now = srcDims(c); if (was[0] / was[1] !== now[0] / now[1]) ed.split = null; }
  }
  else {
    var url = imgUrl(c);
    if (url) {
      var im = posterImgs[url];
      if (!im) { im = posterImgs[url] = new Image(); im.onload = drawSplit; im.src = url; }
      if (im.complete && im.naturalWidth) { src = im; vw = im.naturalWidth; vh = im.naturalHeight; }
    }
  }
  var dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  var x = cv.getContext("2d");
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.fillStyle = "#15101f"; x.fillRect(0, 0, W, H);
  if (!src) return;
  var sp = splitOf(c, ed), d = srcDims(c), top = Math.round(H * sp.r);
  var hc = fitBox(sp.cam, regionAspect(sp.r, "cam"), d[0], d[1]), hg = fitBox(sp.game, regionAspect(sp.r, "game"), d[0], d[1]);
  drawPart(x, src, vw, vh, sp.cam, hc, 0, 0, W, top);
  drawPart(x, src, vw, vh, sp.game, hg, 0, top, W, H - top);
  var dg = document.getElementById("spdbg");
  if (dg) dg.textContent = "r " + sp.r.toFixed(2) + " · cam " + sp.cam.map(function (q) { return q.toFixed(2); }).join(",") + " · game " + sp.game.map(function (q) { return q.toFixed(2); }).join(",") +
    " · " + (src === v ? "video" : "img") + " " + vw + "×" + vh + " · src " + d.join("×") + " · cv " + cv.width + "×" + cv.height + " / " + W + "×" + H;
}
// шов сдвинули: берём кусок внутри прежней рамки (не захватываем лишнее вокруг вебки)
function inscribe(box0, a0, a1, d) {
  var h0 = box0[2] * d[0] / a0 / d[1], cx = box0[0] + box0[2] / 2, cy = box0[1] + h0 / 2;
  var w = Math.min(box0[2], h0 * d[1] * a1 / d[0]), h = w * d[0] / a1 / d[1];
  var box = [cx - w / 2, cy - h / 2, w];
  fitBox(box, a1, d[0], d[1]);
  return box;
}
function splitGestureStart(vp) {
  var c = clipById(S.edit), sp = splitOf(c, S.ed), rect = vp.getBoundingClientRect();
  var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
  var y = (b ? (a.y + b.y) / 2 : a.y) - rect.top, seamY = rect.height * sp.r;
  var part = !b && Math.abs(y - seamY) < 22 ? "seam" : y < seamY ? "cam" : "game";
  if (gesture && gesture.split && b) part = gesture.part === "seam" ? "cam" : gesture.part;  // второй палец — щипок той же части
  var box = part === "seam" ? null : sp[part];
  gesture = { split: true, part: part, x: b ? (a.x + b.x) / 2 : a.x, y: b ? (a.y + b.y) / 2 : a.y, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0,
    box: box ? box.slice() : null, cam0: sp.cam.slice(), game0: sp.game.slice(), r: sp.r, top: rect.top, W: rect.width, H: rect.height };
}
function splitGestureMove(vp) {
  var c = clipById(S.edit), sp = splitOf(c, S.ed), g = gesture, d = srcDims(c);
  var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
  var x = b ? (a.x + b.x) / 2 : a.x, y = b ? (a.y + b.y) / 2 : a.y;
  if (g.part === "seam") {
    sp.r = Math.round(Math.max(0.2, Math.min(0.7, (y - g.top) / g.H)) * 1000) / 1000;
    var seam = document.getElementById("seam");
    if (seam) seam.style.top = (sp.r * 100).toFixed(2) + "%";
    sp.cam = inscribe(g.cam0, regionAspect(g.r, "cam"), regionAspect(sp.r, "cam"), d);
    sp.game = inscribe(g.game0, regionAspect(g.r, "game"), regionAspect(sp.r, "game"), d);
  } else {
    var box = g.box.slice(), aspect = regionAspect(sp.r, g.part), regionH = g.H * (g.part === "cam" ? sp.r : 1 - sp.r);
    if (b && g.d > 10) {  // щипок: меньше область — крупнее картинка
      var k = Math.hypot(a.x - b.x, a.y - b.y) / g.d, cx = box[0] + box[2] / 2, hf0 = box[2] * d[0] / aspect / d[1], cy = box[1] + hf0 / 2;
      box[2] = Math.max(0.03, Math.min(1, g.box[2] / k));
      var hf1 = box[2] * d[0] / aspect / d[1];
      box[0] = cx - box[2] / 2; box[1] = cy - hf1 / 2;
    }
    var hf = box[2] * d[0] / aspect / d[1];
    box[0] -= (x - g.x) * box[2] / g.W;
    box[1] -= (y - g.y) * hf / regionH;
    fitBox(box, aspect, d[0], d[1]);
    sp[g.part] = box;
  }
  drawSplit();
}

function c0() { return clipById(S.edit) || {}; }
function refreshFg() {
  var c = clipById(S.edit);
  if (!c || !S.ed) return;
  var els = document.querySelectorAll(".vp .fg"), st = fgStyle(c, S.ed);
  for (var i = 0; i < els.length; i++) els[i].setAttribute("style", st);
  var z = document.getElementById("zoom"), b = document.getElementById("bx");
  if (z) { z.value = Math.round(S.ed.zoom * 100); z.style.setProperty("--p", ((S.ed.zoom * 100 - 50) / 250 * 100).toFixed(0) + "%"); document.getElementById("zoomv").textContent = Math.round(S.ed.zoom * 100) + "%"; }
  if (b) { b.value = Math.round(S.ed.bx * 100); b.style.setProperty("--p", Math.round(S.ed.bx * 100) + "%"); }
}
var touches = {}, gesture = null;
function gestureStart() {
  var ids = Object.keys(touches);
  if (!ids.length) { gesture = null; return; }
  var a = touches[ids[0]], b = touches[ids[1]];
  gesture = { x: b ? (a.x + b.x) / 2 : a.x, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, zoom: S.ed.zoom, bx: S.ed.bauto ? bxAt(c0(), S.ed, curVt()) : S.ed.bx };
}
// Края выделения на шкале: взяли палец рядом с краем — тянем его (кадр на краю виден в превью)
var tlDrag = null;
root.addEventListener("pointerdown", function (e) {
  var tl = e.target.closest && e.target.closest("#tl"), c = clipById(S.edit);
  if (!tl || !c || !S.ed) return;
  var r = tl.getBoundingClientRect(), span = c.win[1] - c.win[0];
  var px = function (v) { return r.left + (v - c.win[0]) / span * r.width; };
  var ds = Math.abs(e.clientX - px(S.ed.start)), de = Math.abs(e.clientX - px(S.ed.end));
  if (Math.min(ds, de) > 28) { tlDrag = null; return; }  // далеко от краёв — это перемотка
  tlDrag = { w: ds <= de ? "start" : "end", x: e.clientX, moved: false, r: r };
  if (ds === de) tlDrag.w = e.clientX < px(S.ed.start) ? "start" : "end";
  try { tl.setPointerCapture(e.pointerId); } catch (er) {}
  var v = document.getElementById("vid"); if (v) v.pause();
});
root.addEventListener("pointermove", function (e) {
  if (!tlDrag || !S.ed) return;
  var c = clipById(S.edit), ed = S.ed;
  if (!c) return;
  if (!tlDrag.moved && Math.abs(e.clientX - tlDrag.x) < 3) return;
  tlDrag.moved = true;
  var r = tlDrag.r, L = lims(c);
  var v = c.win[0] + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (c.win[1] - c.win[0]);
  v = Math.round(v * 10) / 10;
  if (tlDrag.w === "start") ed.start = Math.max(L[0], Math.min(ed.end - 3, v));
  else ed.end = Math.min(L[1], Math.max(ed.start + 3, v));
  var pc = function (x) { return ((x - c.win[0]) / (c.win[1] - c.win[0]) * 100).toFixed(2) + "%"; };
  var sel = document.getElementById("tlsel");
  if (sel) { sel.style.left = pc(ed.start); sel.style.width = ((ed.end - ed.start) / (c.win[1] - c.win[0]) * 100).toFixed(2) + "%"; }
  var hs = document.getElementById("hd-start"), he = document.getElementById("hd-end");
  if (hs) hs.style.left = pc(ed.start); if (he) he.style.left = pc(ed.end);
  var lab = document.getElementById("tllab"); if (lab) lab.textContent = tlLabel(c, ed);
  drawWave();
  var tv = document.getElementById("tv-" + tlDrag.w); if (tv) tv.textContent = mmss((tlDrag.w === "start" ? ed.start : ed.end) - c.win[0]);
  document.getElementById("tl").classList.add("drag");
  seekTo(tlDrag.w === "start" ? ed.start - c.win[0] : Math.max(ed.start - c.win[0], ed.end - c.win[0] - 0.1));
});
function tlDragEnd() {
  if (!tlDrag) return;
  if (tlDrag.moved) {
    haptic(); saveEd(); render();
    setTimeout(function () { tlDrag = null; }, 80);  // до этого «перемотка» от того же нажатия гасится
  } else tlDrag = null;
}
root.addEventListener("pointerup", tlDragEnd);
root.addEventListener("pointercancel", function () { if (tlDrag && tlDrag.moved) { saveEd(); render(); } tlDrag = null; });
root.addEventListener("pointerdown", function (e) {
  var vp = e.target.closest && e.target.closest("#vp.drag");
  if (!vp || e.target.closest("button") || !S.ed || (S.ed.format !== "blur" && S.ed.format !== "split")) return;
  touches[e.pointerId] = { x: e.clientX, y: e.clientY };
  try { vp.setPointerCapture(e.pointerId); } catch (er) {}
  if (S.ed.format === "split") { splitGestureStart(vp); return; }
  gestureStart();
});
root.addEventListener("pointermove", function (e) {
  if (!gesture || !touches[e.pointerId] || !S.ed) return;
  touches[e.pointerId] = { x: e.clientX, y: e.clientY };
  var vp = document.getElementById("vp");
  if (!vp) return;
  if (gesture.split) { splitGestureMove(vp); return; }
  var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]], W = vp.offsetWidth;
  var x = b ? (a.x + b.x) / 2 : a.x;
  var z = gesture.zoom;
  if (b && gesture.d > 10) z = Math.max(0.5, Math.min(3, gesture.zoom * Math.hypot(a.x - b.x, a.y - b.y) / gesture.d));
  S.ed.zoom = Math.round(z * 100) / 100;
  var free = Math.abs(S.ed.zoom - 1) * W;  // на сколько пикселей картинка может ездить
  var dx = x - gesture.x;
  if (Math.abs(dx) > 4 && S.ed.bauto) S.ed.bauto = false;  // двигаете сами — «центр внимания» выключается
  S.ed.bx = free < 1 ? 0.5 : Math.max(0, Math.min(1, gesture.bx + (S.ed.zoom > 1 ? -dx : dx) / free));
  refreshFg();
});
function gestureEnd(e) {
  if (!touches[e.pointerId]) return;
  delete touches[e.pointerId];
  var wasSplit = gesture && gesture.split;
  if (wasSplit) {
    var vp = document.getElementById("vp");
    if (Object.keys(touches).length && vp) splitGestureStart(vp); else { gesture = null; saveEd(); refreshPreview(); }
    return;
  }
  gestureStart();
  if (!gesture) saveEd();
}
root.addEventListener("pointerup", gestureEnd);
root.addEventListener("pointercancel", gestureEnd);

root.addEventListener("input", function (e) {
  var id = e.target.id;
  if (id === "ptext" && S.ed) {
    S.ed.text = e.target.value.slice(0, 70);
    document.getElementById("pcount").textContent = S.ed.text.length + "/70";
    refreshPreview(); saveEd();
    return;
  }
  if ((id === "zoom" || id === "bx") && S.ed) {
    if (id === "zoom") {
      S.ed.zoom = Number(e.target.value) / 100;
      e.target.style.setProperty("--p", ((S.ed.zoom * 100 - 50) / 250 * 100).toFixed(0) + "%");
      document.getElementById("zoomv").textContent = Math.round(S.ed.zoom * 100) + "%";
    } else {
      S.ed.bx = Number(e.target.value) / 100; S.ed.bauto = false;
      e.target.style.setProperty("--p", e.target.value + "%");
    }
    refreshFg(); saveEd();
    return;
  }
  if (id === "frame" && S.ed) {
    S.ed.frame = Number(e.target.value) / 100;
    e.target.style.setProperty("--p", e.target.value + "%");
    refreshPreview(); saveEd();
    return;
  }
  if (id !== "q") return;
  S.q = e.target.value;
  clearTimeout(searchTimer);
  var q = S.q.trim();
  if (q.length < 2) { S.results = []; viewResults(); return; }
  searchTimer = setTimeout(function () {
    var seq = ++searchSeq;
    api("search?q=" + encodeURIComponent(q)).then(function (d) {
      if (seq === searchSeq) { S.results = d.results; viewResults(); }
    }).catch(function () {});
  }, 350);
});
layer.addEventListener("input", function (e) {
  if (e.target.id === "rules" && S.learn) { S.learn.rules = e.target.value; return; }
  var k = e.target.dataset && e.target.dataset.shape;
  if (k && S.ed) {
    var r = SHAPE[k], v = r[0] + (r[1] - r[0]) * Number(e.target.value) / 100;
    S.ed.style[k] = Math.round(v * 1000) / 1000;
    e.target.style.setProperty("--p", e.target.value + "%");
    document.getElementById("shv-" + k).textContent = shapeLabel(k, S.ed.style[k]);
    refreshPreview(); saveEd();
    return;
  }
  if (e.target.id === "posy" && S.ed) {
    S.ed.style.y = Number(e.target.value) / 100;
    S.ed.style.pos = Math.abs(S.ed.style.y - 0.5) < 0.04 ? "middle" : S.ed.style.y < 0.5 ? "top" : "bottom";
    e.target.style.setProperty("--p", ((S.ed.style.y * 100 - 5) / 90 * 100).toFixed(0) + "%");
    document.getElementById("posv").textContent = Math.round(S.ed.style.y * 100) + "%";
    var pb = document.querySelectorAll('[data-f="pos"]');
    for (var i = 0; i < pb.length; i++) pb[i].classList.toggle("on", pb[i].dataset.v === S.ed.style.pos);
    refreshPreview(); saveEd();
    return;
  }
  if (e.target.id === "opacity" && S.ed) {
    S.ed.style.opacity = Number(e.target.value);
    e.target.style.setProperty("--p", S.ed.style.opacity + "%");
    document.getElementById("opv").textContent = S.ed.style.opacity + "%";
    refreshPreview(); saveEd();
    return;
  }
  if (e.target.id !== "cutn") return;
  S.runN = e.target.value.replace(/[^0-9]/g, "").slice(0, 2);
  if (e.target.value !== S.runN) e.target.value = S.runN;
  document.getElementById("cutgo").innerHTML = I.play + cutLabel();
});
layer.addEventListener("keydown", function (e) {
  if (e.target.id === "cutn" && e.key === "Enter") { e.preventDefault(); document.getElementById("cutgo").click(); }
});
root.addEventListener("keydown", function (e) {
  if ((e.target.id === "q" || e.target.id === "ptext") && e.key === "Enter") e.target.blur();
});

function onClick(e) {
  var el = e.target.closest("[data-act]");
  if (!el) return;
  var act = el.dataset.act, login = el.dataset.login, s = login && byLogin(login);
  if (act === "theme-open") { S.themeOpen = !S.themeOpen; haptic(); render(); return; }
  if (act === "mode") { MODE = el.dataset.v === "light" ? "light" : "dark"; saveJSON("mode", MODE); applyTheme(); haptic(); render(); return; }
  if (act === "theme") { THEME = el.dataset.v; saveJSON("theme", THEME); applyTheme(); S.themeOpen = false; haptic(); render(); return; }
  if (S.themeOpen) { S.themeOpen = false; render(); }
  if (act === "link") {
    e.preventDefault();
    if (tg && tg.openLink) tg.openLink(el.getAttribute("href")); else window.open(el.getAttribute("href"));
    return;
  }
  if (act === "lang") {
    var next = el.dataset.v;
    if (next === LANG) return;
    LANG = next;
    try { localStorage.setItem("uiLang", LANG); } catch (e2) {}
    haptic(); render();
    api("lang", { lang: LANG }).catch(fail);
    return;
  }
  if (act === "tab") {
    var v = el.dataset.v;
    if (v === S.tab) { if (v === "list") S.open = null; if (v === "clips") { saveEd(); S.edit = null; } }
    S.sel = null; S.selConfirm = false; S.confirmCancel = null;
    S.tab = v;
    if (v === "now") poll();
    if (v === "clips") loadClips();
    render(); window.scrollTo(0, 0); schedule(); haptic(); return;
  }
  if (act === "open") { haptic(); openStreamer(login); return; }
  if (act === "auto" && s) {
    s.enabled = !s.enabled; haptic(); render();
    api("update", { login: login, enabled: s.enabled }).catch(function (err) { s.enabled = !s.enabled; render(); fail(err); });
    return;
  }
  if (act === "run") { S.sheet = login; S.sheetKind = "run"; S.sheetAnim = true; haptic(); render(); return; }
  if (act === "top") { S.sheet = login; S.sheetKind = "top"; S.sheetAnim = true; haptic(); render(); return; }
  if (act === "cut-step") {
    var cur0 = Math.round(Number(S.runN)) || 0;
    S.runN = String(Math.max(1, Math.min(MAX_CUT, cur0 + Number(el.dataset.d))));
    document.getElementById("cutn").value = S.runN;
    document.getElementById("cutgo").innerHTML = I.play + cutLabel();
    haptic(); return;
  }
  if (act === "cut-go") {
    var k = Number(S.runN);
    if (!(k >= 1 && k <= MAX_CUT && k === Math.round(k))) { toast(t("numRange"), true); return; }
    try { localStorage.setItem("cutN", String(k)); } catch (e2) {}
    var l2 = S.sheet; S.sheet = null; render(); startRun(l2, "run", k); return;
  }
  if (act === "close") { S.sheet = null; render(); return; }
  if (act === "learn-add") {
    var inp = document.getElementById("refurl"), u = inp ? inp.value.trim() : "";
    if (!u) { if (inp) inp.focus(); return; }
    S.pending.learn = 1; haptic(); redrawSheet();
    api("learn", { url: u }).then(function (d) { S.learn = d; S.taste = d.taste; toast(t("learnAdded")); loadLearn(); })
      .catch(fail).then(function () { delete S.pending.learn; redrawSheet(); });
    return;
  }
  if (act === "learn-retry") {
    haptic();
    api("learn", { retry: el.dataset.v }).then(function (d) { S.learn = d; S.taste = d.taste; toast(t("learnAdded")); loadLearn(); }).catch(fail);
    return;
  }
  if (act === "learn-del") {
    haptic();
    api("learn", { remove: el.dataset.v }).then(function (d) { S.learn = d; S.taste = d.taste; redrawSheet(); }).catch(fail);
    return;
  }
  if (act === "learn-rules") {
    var ta = document.getElementById("rules");
    haptic();
    api("learn", { rules: ta ? ta.value : "" }).then(function (d) { S.learn = d; if (ta) ta.blur(); toast(t("learnSaved")); }).catch(fail);
    return;
  }
  if (act === "learn-style") {
    var tz = (S.learn && S.learn.taste) || S.taste;
    if (!tz) return;
    var ns = styleFromTaste(tz);
    var base = Object.assign({}, DEFAULT_STYLE, loadJSON("plateStyle", {}), ns);
    saveJSON("plateStyle", base);
    if (S.ed) { Object.assign(S.ed.style, ns); saveEd(); }
    haptic(); toast(t("learnStyled")); render(); return;
  }
  if (act === "n") { S.topN = Number(el.dataset.v); haptic(); render(); return; }
  if (act === "top-go") { var l = S.sheet; S.sheet = null; render(); startRun(l, "top", S.topN); return; }
  if (act === "add") {
    var r = S.results.find(function (x) { return x.login === login; });
    if (r && r.added) { openStreamer(login); return; }
    haptic();
    api("add", { login: login }).then(function () {
      S.q = ""; S.results = []; toast(t("addedOk"));
      return load();
    }).catch(fail);
    return;
  }
  // клипы и редактор
  if (act === "cv") {
    var f = el.dataset.f;
    S.cv[f] = f === "grid" ? el.dataset.v === "1" : el.dataset.v;
    saveJSON("clipView", S.cv); haptic(); render(); return;
  }
  if (act === "edit") { haptic(); openEditor(el.dataset.id); return; }
  if (act === "sel-on") { S.sel = {}; S.selConfirm = false; haptic(); render(); return; }
  if (act === "sel-off") { S.sel = null; S.selConfirm = false; haptic(); render(); return; }
  if (act === "sel" && S.sel) {
    var sid = el.dataset.id;
    if (S.sel[sid]) delete S.sel[sid]; else S.sel[sid] = true;
    S.selConfirm = false; haptic(); render(); return;
  }
  if (act === "sel-all" && S.sel) {
    var vis = (S.clips || []).filter(function (x) { return S.cv.ch === "all" || x.login === S.cv.ch; });
    var on = vis.length && vis.every(function (x) { return S.sel[x.id]; });
    vis.forEach(function (x) { if (on) delete S.sel[x.id]; else S.sel[x.id] = true; });
    S.selConfirm = false; haptic(); render(); return;
  }
  if (act === "sel-del" && S.sel) {
    var ids = Object.keys(S.sel);
    if (!ids.length) return;
    if (!S.selConfirm) { S.selConfirm = true; haptic(); render(); return; }
    removeClips(ids); return;
  }
  if (act === "undo-del") { undoRemove(); return; }
  if (act === "job-cancel") {
    var jid = el.dataset.id;
    if (S.confirmCancel !== jid) { S.confirmCancel = jid; haptic(); render(); return; }
    S.confirmCancel = null; el.disabled = true;
    api("job-cancel", { id: jid }).then(function (d) {
      S.jobs = S.jobs.map(function (j) { return j.id === jid ? (d.job || Object.assign({}, j, { status: "cancelled" })) : j; });
      toast(t("jobCancelled")); render(); poll();
    }).catch(function (e2) { fail(e2); render(); });
    return;
  }
  if (act === "back") { back(); return; }
  var c = clipById(S.edit), ed = S.ed;
  if (c && ed) {
    if (act === "trim") {
      var d = Number(el.dataset.d), vv = document.getElementById("vid");
      var L2 = lims(c);
      if (el.dataset.w === "start") ed.start = Math.max(L2[0], Math.min(ed.end - 3, ed.start + d));
      else ed.end = Math.min(L2[1], Math.max(ed.start + 3, ed.end + d));
      ed.start = Math.round(ed.start * 100) / 100; ed.end = Math.round(ed.end * 100) / 100;
      if (vv) vv.pause();
      haptic(); saveEd(); render();
      // показываем кадр на новой границе
      seekTo(el.dataset.w === "start" ? ed.start - c.win[0] : Math.max(ed.start - c.win[0], ed.end - c.win[0] - 0.1));
      return;
    }
    if (act === "play") { togglePlay(); return; }
    if (act === "nudge") {  // плеер на 0,5 с назад / вперёд — чтобы точно попасть в начало и конец паузы
      var vn = document.getElementById("vid");
      if (vn) { vn.pause(); seekTo((c.pv_off || 0) + vn.currentTime + Number(el.dataset.d)); haptic(); }
      return;
    }
    if (act === "cut") {
      var T = Math.round(nowT(c) * 100) / 100, hit = S.cutA == null && skipAt(ed, T);
      if (hit) {  // видео внутри вырезки — вернуть этот кусок
        ed.skips = ed.skips.filter(function (p) { return p !== hit; });
        haptic(); saveEd(); render(); toast(t("cutBack")); return;
      }
      if (S.cutA == null) {
        S.cutA = Math.max(ed.start, Math.min(ed.end, T));
        var vv2 = document.getElementById("vid"); if (vv2) vv2.pause();
        haptic(); render(); toast(t("cutHint")); return;
      }
      var a0 = Math.max(ed.start, Math.min(S.cutA, T)), b0 = Math.min(ed.end, Math.max(S.cutA, T));
      S.cutA = null;
      if (b0 - a0 < 0.3) { render(); toast(t("cutShort"), true); return; }
      var list = (ed.skipOff ? [] : (ed.skips || []).slice()).concat([[a0, b0]]).sort(function (x, y) { return x[0] - y[0]; }), merged = [];
      list.forEach(function (p) { var l = merged[merged.length - 1]; if (l && p[0] <= l[1]) l[1] = Math.max(l[1], p[1]); else merged.push([p[0], p[1]]); });
      ed.skips = merged; ed.skipOff = false;
      if (ed.end - ed.start - skipSum(ed) < 3) { ed.skips = ed.skips.filter(function (p) { return !(p[0] === a0 && p[1] === b0); }); toast(t("cutShort"), true); render(); return; }
      haptic(); saveEd(); render(); toast(t("cutDone", (b0 - a0).toFixed(1)));
      return;
    }
    if (act === "seek") {
      if (tlDrag && tlDrag.moved) { tlDrag = null; return; }
      tlDrag = null;
      var r = el.getBoundingClientRect();
      var frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      seekTo(frac * (c.win[1] - c.win[0]));
      return;
    }
    if (act === "trim-reset") { ed.start = c.sel[0]; ed.end = c.sel[1]; haptic(); saveEd(); render(); return; }
    if (act === "fmt") {
      ed.format = el.dataset.v; haptic();
      if (ed.format === "split") { needCam(c); if (!ed.split) ed.style.y = splitOf(c, ed).r; }
      saveEd(); render(); return;
    }
    if (act === "cam-find") { findCam(c, true); return; }
    if (act === "blur-reset") { ed.zoom = 1.35; ed.bx = 0.5; ed.bauto = false; haptic(); saveEd(); render(); return; }
    if (act === "bauto") { ed.bauto = !ed.bauto; if (ed.bauto && ed.zoom <= 1) ed.zoom = 1.35; haptic(); saveEd(); render(); return; }
    if (act === "auto-frame") { ed.auto = !ed.auto; haptic(); saveEd(); render(); return; }
    if (act === "quote") { ed.text = c.quote.slice(0, 70); haptic(); saveEd(); render(); return; }
    if (act === "learn") { S.sheet = "learn"; S.sheetKind = "learn"; S.sheetAnim = true; haptic(); render(); loadLearn(); return; }
    if (act === "style") { S.sheet = "style"; S.sheetKind = "style"; S.sheetAnim = true; haptic(); render(); return; }
    if (act === "st") {
      var f = el.dataset.f, val = el.dataset.v;
      ed.style[f] = f === "weight" || f === "outline" ? Number(val) : val;
      if (f === "pos") ed.style.y = POS_Y[val];
      haptic(); saveEd(); redrawSheet(); refreshPreview(); return;
    }
    if (act === "ai") { askAi(c, el.dataset.v === "refresh" ? "refresh" : "idea"); return; }
    if (act === "ai-auto") { askAi(c, "auto"); return; }
    if (act === "ai-info") { S.aiInfo = !S.aiInfo; haptic(); render(); return; }
    if (act === "split-reset") { ed.split = null; splitOf(c, ed); haptic(); saveEd(); render(); return; }
    if (act === "ai-apply") { haptic(); applyAndShow(c, c.ai, false); return; }
    if (act === "ai-skips") { ed.skipOff = !ed.skipOff; saveEd(); haptic(); render(); return; }
    if (act === "ai-undo") { if (S.aiUndo && S.aiUndo.id === c.id) { S.ed = S.aiUndo.ed; S.aiUndo = null; S.aiDone = null; saveEd(); haptic(); render(); } return; }
    if (act === "ai-text") { askTitles(c); return; }
    if (act === "tt-pick") { ed.text = (S.tt && S.tt.titles[Number(el.dataset.v)]) || ed.text; haptic(); saveEd(); render(); return; }
    if (act === "ai-title") { ed.text = c.ai.titles[Number(el.dataset.v)] || ed.text; haptic(); saveEd(); render(); return; }
    if (act === "shape-reset") {
      Object.keys(SHAPE).forEach(function (k) { ed.style[k] = SHAPE[k][2]; });
      haptic(); saveEd(); redrawSheet(); refreshPreview(); return;
    }
    if (act === "preset") {
      Object.assign(ed.style, PRESETS[Number(el.dataset.v)][1]);
      haptic(); saveEd(); redrawSheet(); refreshPreview(); return;
    }
    if (act === "build") { startBuild(); return; }
    if (act === "clip-remove") {
      if (!S.confirmClipDel) { S.confirmClipDel = true; haptic(); render(); return; }
      var id = c.id;
      api("clip-remove", { id: id }).then(function () {
        S.clips = S.clips.filter(function (x) { return x.id !== id; });
        try { localStorage.removeItem("ed:" + id); } catch (e3) {}
        S.edit = null; toast(t("clipRemoved")); render();
      }).catch(fail);
      return;
    }
  }
  var cur = byLogin(S.open);
  if (act === "step" && cur) {
    var fl = el.dataset.f, dd = Number(el.dataset.d), cs = cur.settings;
    if (fl === "min_len") cs.min_len = Math.max(5, Math.min(cs.max_len - 5, cs.min_len + dd));
    if (fl === "max_len") cs.max_len = Math.max(cs.min_len + 5, Math.min(180, cs.max_len + dd));
    haptic(); render(); saveSettings(cur); return;
  }
  if (act === "set" && cur) { cur.settings[el.dataset.f] = el.dataset.v; haptic(); render(); saveSettings(cur); return; }
  if (act === "remove" && cur) {
    if (!S.confirmDel) { S.confirmDel = true; haptic(); render(); return; }
    api("remove", { login: cur.login }).then(function () {
      S.streamers = S.streamers.filter(function (x) { return x.login !== cur.login; });
      S.open = null; toast(t("removed", cur.display)); render();
    }).catch(fail);
  }
}
root.addEventListener("click", onClick);
layer.addEventListener("click", onClick);
document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(); });

if (tg) {
  tg.ready();
  tg.expand();
  applyTheme();
  try { if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); } catch (e) {}
  if (tg.BackButton) tg.BackButton.onClick(back);
}
// шрифт плашки нужен для точного переноса строк в превью
try {
  if (document.fonts) {
    Promise.all([500, 700, 900].map(function (w) {
      return Promise.all([document.fonts.load(w + " 20px Montserrat"), document.fonts.load(w + " 20px 'TikTok Sans'")]);
    })).then(function () { refreshPreview(); });
  }
} catch (e) {}
if (!INIT) {
  root.innerHTML = '<main class="page"><h1>Clipper</h1><div class="card empty">' + t("openInTg") + "</div></main>";
} else {
  render();
  load().then(schedule);
}
}
</script>
</body>
</html>
`;

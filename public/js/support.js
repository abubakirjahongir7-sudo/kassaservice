// Texnik yordam oynasi: telefon raqami, Telegram va WhatsApp tugmalari.
// Raqam va manzillarni shu yerda o'zgartiring (hozir namunaviy).
export const SUPPORT = {
  phone: '+7 900 000-00-00',
  telegram: 'kassapro_support', // Telegram foydalanuvchi nomi, @ belgisisiz
  whatsapp: '79000000000', // faqat raqamlar, + belgisisiz
};

const CSS = `
.sp-back { position: fixed; inset: 0; z-index: 200; background: rgba(0, 20, 40, .55); display: flex; align-items: center; justify-content: center; padding: 16px; }
.sp-box { width: 100%; max-width: 360px; background: #fff; color: #1c1f24; border-radius: 20px; padding: 28px 24px 22px; text-align: center; box-shadow: 0 24px 60px rgba(0, 0, 0, .3); font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; position: relative; }
.sp-ico { width: 56px; height: 56px; margin: 0 auto 12px; border-radius: 16px; display: grid; place-items: center; background: linear-gradient(145deg, #00b3b8, #00566f); color: #fff; }
.sp-ico svg { width: 28px; height: 28px; }
.sp-box h2 { margin: 0; font-size: 20px; }
.sp-box p { margin: 6px 0 0; color: #6b7280; font-size: 14px; }
.sp-phone { display: block; margin: 18px 0 18px; font-size: 26px; font-weight: 800; color: #1c1f24; text-decoration: none; font-variant-numeric: tabular-nums; }
.sp-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.sp-btn { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; border-radius: 12px; color: #fff; font-weight: 700; text-decoration: none; font-size: 15px; }
.sp-btn svg { width: 20px; height: 20px; }
.sp-tg { background: #229ed9; }
.sp-wa { background: #25d366; }
.sp-x { position: absolute; top: 10px; right: 10px; width: 36px; height: 36px; border: 0; border-radius: 50%; background: #f0f2f5; cursor: pointer; font-size: 20px; line-height: 1; color: #6b7280; }
`;

export const SUPPORT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-3a8 8 0 0 1 16 0v3"/><rect x="2.5" y="13" width="4" height="6" rx="1.5"/><rect x="17.5" y="13" width="4" height="6" rx="1.5"/><path d="M19.5 19c0 1.7-2 2.5-5.5 2.5"/></svg>';
const TG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21.4 4.3 2.9 11.4c-1.3.5-1.2 1.2-.2 1.5l4.7 1.5 1.8 5.6c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.7c.3-1.3-.5-1.9-1.4-1.5zM8.9 14l9-5.7c.4-.3.8-.1.5.2l-7.4 6.7-.3 3.2-1.8-4.4z"/></svg>';
const WA = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.7.3-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>';

export function openSupport() {
  if (!document.getElementById('sp-css')) {
    const s = document.createElement('style');
    s.id = 'sp-css';
    s.textContent = CSS;
    document.head.append(s);
  }
  const back = document.createElement('div');
  back.className = 'sp-back';
  back.innerHTML = `<div class="sp-box" role="dialog" aria-label="Техподдержка">
    <button class="sp-x" aria-label="Закрыть">×</button>
    <div class="sp-ico">${SUPPORT_ICON}</div>
    <h2>Техподдержка Kassapro</h2>
    <p>Звоните или пишите — поможем</p>
    <a class="sp-phone" href="tel:${SUPPORT.phone.replace(/[^\d+]/g, '')}">${SUPPORT.phone}</a>
    <div class="sp-btns">
      <a class="sp-btn sp-tg" href="https://t.me/${SUPPORT.telegram}" target="_blank" rel="noopener">${TG}Telegram</a>
      <a class="sp-btn sp-wa" href="https://wa.me/${SUPPORT.whatsapp}" target="_blank" rel="noopener">${WA}WhatsApp</a>
    </div>
  </div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.querySelector('.sp-x').addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
}

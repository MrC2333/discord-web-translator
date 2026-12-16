/* 把页面里的原生 <select> 换成和页内悬浮面板一致的自定义下拉
 *
 * 为什么不能直接给 <select> 写样式：展开的选项列表是操作系统绘制的，
 * 圆角、半透明、悬停色全都改不了。所以这里保留原生 select 当「数据源」，
 * 把它隐藏，在旁边放一个按钮 + 浮层，两边双向同步：
 *
 *   · 既有代码读 sel.value / sel.options、监听 change —— 完全不用改
 *   · fillSelect() 重建选项后调一次 DXT_SELECT.refreshAll() 就能刷新显示
 */
(function (root) {
  'use strict';

  /** 给一个原生 select 套上自定义外观 */
  function enhance(select) {
    if (!select || select.__dxtsSync) return;

    // 外层容器（宽度由页面 CSS 控制）
    const wrap = document.createElement('span');
    wrap.className = 'dxts';
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    select.classList.add('dxts-native');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dxts-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    const label = document.createElement('span');
    label.className = 'dxts-label';
    const caret = document.createElement('span');
    caret.className = 'dxts-caret';
    caret.textContent = '▾';
    btn.append(label, caret);
    wrap.appendChild(btn);

    const menu = document.createElement('div');
    menu.className = 'dxts-menu';
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;

    /** 把原生 select 的当前值同步到按钮文字 */
    function sync() {
      const opt = select.options[select.selectedIndex];
      label.textContent = opt ? opt.text : '';
      btn.title = label.textContent;
      btn.disabled = !!select.disabled;
    }

    function render() {
      menu.innerHTML = '';
      Array.from(select.options).forEach((o, i) => {
        const item = document.createElement('div');
        item.className = 'dxts-opt' + (i === select.selectedIndex ? ' is-active' : '');
        item.textContent = o.text;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', i === select.selectedIndex ? 'true' : 'false');
        item.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (i === select.selectedIndex) {
            close();
            return;
          }
          select.selectedIndex = i;
          sync();
          close();
          // 走原生事件，页面里既有的 change 处理逻辑照常触发
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        menu.appendChild(item);
      });
    }

    /** 先量尺寸再定位：右对齐按钮，下方放不下就往上翻 */
    function position() {
      const r = btn.getBoundingClientRect();
      menu.style.minWidth = Math.round(r.width) + 'px';
      menu.style.left = '-9999px';
      menu.style.top = '-9999px';
      const mw = menu.offsetWidth;
      const mh = menu.offsetHeight;
      let left = r.right - mw;
      if (left + mw > window.innerWidth - 8) left = window.innerWidth - 8 - mw;
      if (left < 8) left = 8;
      const below = r.bottom + 6;
      const top = below + mh > window.innerHeight - 8 ? Math.max(8, r.top - 6 - mh) : below;
      menu.style.left = Math.round(left) + 'px';
      menu.style.top = Math.round(top) + 'px';
    }

    // 页面滚动时不关闭菜单，只重新定位；按钮滚出视口才收起。
    // （设置页里滚动一下就把下拉弹掉很难用）
    function onScroll(ev) {
      const t = ev.target;
      if (t === menu) return;
      if (t && t.nodeType === 1 && menu.contains(t)) return;
      const r = btn.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) {
        close();
        return;
      }
      position();
    }

    function onOutside(ev) {
      if (menu.contains(ev.target) || btn.contains(ev.target)) return;
      close();
    }

    function close() {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      menu.remove();
      document.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    }

    function open() {
      render();
      (document.body || document.documentElement).appendChild(menu);
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      position();
      document.addEventListener('mousedown', onOutside, true);
      window.addEventListener('resize', close);
      window.addEventListener('scroll', onScroll, true);
    }

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (menu.hidden) open();
      else close();
    });

    btn.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (menu.hidden) open();
        const items = Array.from(menu.children);
        const active = items.findIndex((item) => item.classList.contains('is-cursor'));
        const step = ev.key === 'ArrowUp' ? -1 : 1;
        const index = active < 0 ? Math.max(select.selectedIndex, 0) : (active + step + items.length) % items.length;
        items.forEach((item, i) => item.classList.toggle('is-cursor', i === index));
        items[index]?.scrollIntoView({ block: 'nearest' });
      } else if (!menu.hidden && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        const item = menu.querySelector('.is-cursor');
        if (item) item.click();
        else close();
      } else if (ev.key === 'Tab') close();
      else if (ev.key === 'Escape' && !menu.hidden) {
        ev.preventDefault();
        close();
        ev.stopPropagation();
      }
    });

    // 选项被重建（fillSelect）时跟着刷新
    const mo = new MutationObserver(() => {
      sync();
      if (!menu.hidden) render();
    });
    mo.observe(select, { childList: true, subtree: true });

    select.addEventListener('change', sync);
    select.__dxtsSync = sync;
    select.__dxtsClose = close;
    sync();
  }

  function enhanceAll(scope) {
    const rootEl = scope || document;
    rootEl.querySelectorAll('select').forEach(enhance);
  }

  /** fillSelect 之后调一次，让按钮文字跟上新值 */
  function refreshAll() {
    document.querySelectorAll('select').forEach((s) => {
      if (s.__dxtsSync) s.__dxtsSync();
    });
  }

  root.DXT_SELECT = { enhanceAll, refreshAll };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => enhanceAll());
  } else {
    enhanceAll();
  }
})(typeof window !== 'undefined' ? window : globalThis);

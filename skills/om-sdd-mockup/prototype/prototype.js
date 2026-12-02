/* Prototype engine: click-through, hotspot hints, presentation mode and back-history.
 *
 * Review comments are not handled here. The SDD review overlay (/__sdd/review.js, loaded
 * before this file) owns them and writes them to mockup/feedback.json, where the agent and
 * sdd.mjs read them. While the overlay is in comment mode it stops clicks before they reach
 * this engine, so a comment on a button never navigates.
 */
(function () {
  'use strict';

  var focusMode = false;
  var hints = false;
  var history = [];
  var toastTimer;

  function element(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      if (key === 'class') node.className = props[key];
      else if (key === 'text') node.textContent = props[key];
      else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), props[key]);
      else node.setAttribute(key, props[key]);
    });
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }

  function screens() {
    return Array.prototype.slice.call(document.querySelectorAll('.screen'));
  }

  function flashToast(text) {
    var existing = document.querySelector('.proto-toast');
    if (existing) existing.remove();
    var toast = element('div', { class: 'toast proto-toast', text: text, role: 'status' });
    document.body.appendChild(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.remove(); }, 2600);
  }

  function updateBackButton() {
    var button = document.querySelector('.proto-back');
    if (button) button.disabled = history.length === 0;
  }

  function goTo(screenId, record) {
    var target = document.getElementById(screenId);
    if (!target || !target.classList.contains('screen')) {
      flashToast('This screen does not exist in the prototype: ' + screenId);
      return;
    }
    if (record !== false) {
      var current = document.querySelector('.screen.is-current');
      if (current && current.id !== screenId) history.push(current.id);
    }
    screens().forEach(function (screen) { screen.classList.remove('is-current'); });
    target.classList.add('is-current');
    if (focusMode) window.scrollTo(0, 0);
    else target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.remove('proto-arrived');
    void target.offsetWidth;
    target.classList.add('proto-arrived');
    if (window.location.hash !== '#' + screenId) window.history.replaceState(null, '', '#' + screenId);
    updateBackButton();
  }

  function goBack() {
    var previous = history.pop();
    if (previous) goTo(previous, false);
    updateBackButton();
  }

  function onDocumentClick(event) {
    if (event.target.closest('.doc-toolbar')) return;
    var hotspot = event.target.closest('[data-goto]');
    if (!hotspot || !hotspot.closest('.frame')) return;
    event.preventDefault();
    goTo(hotspot.getAttribute('data-goto'));
  }

  function prepareHotspots() {
    document.querySelectorAll('[data-goto]').forEach(function (hotspot) {
      var tag = hotspot.tagName.toLowerCase();
      if (tag === 'a' || tag === 'button') return;
      hotspot.setAttribute('role', 'button');
      hotspot.setAttribute('tabindex', '0');
      hotspot.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        goTo(hotspot.getAttribute('data-goto'));
      });
    });
  }

  function buildToolbar() {
    var bar = document.querySelector('.doc-toolbar');
    if (!bar) return;
    var hintsButton = element('button', { class: 'btn btn-outline btn-sm', type: 'button', text: 'Show hotspots', onclick: function () {
      hints = !hints;
      document.body.classList.toggle('proto-hints', hints);
      hintsButton.textContent = hints ? 'Hide hotspots' : 'Show hotspots';
    } });
    var focusButton = element('button', { class: 'btn btn-outline btn-sm', type: 'button', text: 'Presentation', onclick: function () {
      focusMode = !focusMode;
      document.body.classList.toggle('proto-focus', focusMode);
      focusButton.className = 'btn btn-sm ' + (focusMode ? 'btn-primary' : 'btn-outline');
      if (focusMode && !document.querySelector('.screen.is-current')) {
        var firstScreen = screens()[0];
        if (firstScreen) firstScreen.classList.add('is-current');
      }
      updateBackButton();
    } });
    var group = element('div', { class: 'proto-toolbar' }, [hintsButton, focusButton]);
    var themeButton = document.getElementById('theme-toggle');
    if (themeButton) {
      bar.insertBefore(group, themeButton);
      themeButton.style.marginLeft = '0';
    } else {
      bar.appendChild(group);
    }
  }

  function buildBackButton() {
    document.body.appendChild(element('button', { class: 'btn btn-outline proto-back', type: 'button', text: '← Back', onclick: goBack }));
    updateBackButton();
  }

  function start() {
    document.body.classList.add('proto-click');
    buildToolbar();
    buildBackButton();
    prepareHotspots();
    var initial = window.location.hash.slice(1);
    if (initial && document.getElementById(initial)) document.getElementById(initial).classList.add('is-current');
    document.addEventListener('click', onDocumentClick);
    window.addEventListener('keydown', function (event) {
      if (event.key === 'Backspace' && focusMode && event.target === document.body) {
        event.preventDefault();
        goBack();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

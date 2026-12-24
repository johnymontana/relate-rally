import {
  Volume2,
  VolumeX,
  Settings,
  Route,
  CarFront,
  ChevronRight,
  ChevronLeft,
  ChevronsRight,
  Check,
  X,
  Mountain,
  Sun,
  Plus,
  Map,
  MapPinned,
  RotateCcw,
  Pause,
  Play,
  Camera,
  Disc3,
  Keyboard,
  Rotate3d,
  ArrowUpRight,
  ArrowUpLeft,
  ArrowLeft,
} from 'lucide'
const icons = {
  Volume2,
  VolumeX,
  Settings,
  Route,
  CarFront,
  ChevronRight,
  ChevronLeft,
  ChevronsRight,
  Check,
  X,
  Mountain,
  Sun,
  Plus,
  Map,
  MapPinned,
  RotateCcw,
  Pause,
  Play,
  Camera,
  Disc3,
  Keyboard,
  Rotate3d,
  ArrowUpRight,
  ArrowUpLeft,
  ArrowLeft,
  Road: [['path', { d: 'M7 3 3 21M17 3l4 18M12 3v3m0 4v4m0 4v3' }]],
  Finish: [
    ['path', { d: 'M4 21V4c5-4 10 4 16 0v11c-6 4-11-4-16 0' }],
    ['path', { d: 'M4 4v5h5V3.5zM9 9v5l6 2v-5zM15 5v6l5-1V4z', fill: 'currentColor', 'stroke-width': '.5' }],
  ],
}
export function icon(which, size = 21, width = 2) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${icons[
    which
  ]
    .map(
      ([el, attrs]) =>
        `<${el} ${Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ')}/>`,
    )
    .join('')}</svg>`
}
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const clock = (seconds) => {
  const ms = Math.floor(seconds * 1000)
  return (
    [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map((n) => String(n).padStart(2, '0')).join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}
export const $ = (s) => document.querySelector(s)
export const button = (id, label, glyph, cls = 'icon-btn') =>
  `<button class="${cls}" id="${id}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`
export const saved = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem('rally.' + key)) ?? fallback
  } catch {
    return fallback
  }
}
export const store = (key, value) => {
  try {
    localStorage.setItem('rally.' + key, JSON.stringify(value))
  } catch {}
}
export const prefs = {
  sound: true,
  units: 'km',
  camera: 0,
  quality: 'auto',
  assist: true,
  livery: 0,
  ...saved('settings', {}),
}
export const distance = (m) => (m / (prefs.units === 'km' ? 1000 : 1609.344)).toFixed(2) + ' ' + prefs.units
export const percentage = (share) => (share > 0 && share < 0.005 ? '<1' : Math.round(share * 100)) + '%'
export function surfaceSummary(surfaces) {
  return Object.entries(surfaces)
    .filter(([, share]) => share > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([kind, share]) => percentage(share) + ' ' + kind)
    .join(' · ')
}
export const save = () => store('settings', prefs)
let timeout
export function notify(message) {
  const toast = $('#message')
  toast.textContent = message
  toast.classList.add('show')
  clearTimeout(timeout)
  timeout = setTimeout(() => toast.classList.remove('show'), 3600)
}
export const liveries = [
  { name: 'Works Red', accent: 0xe61024, paint: 0xf2f3f6, graphite: 0x181a21 },
  { name: 'Arctic Blue', accent: 0x24bbff, paint: 0x0c2049, graphite: 0xf2f3f5 },
  { name: 'Night Shift', accent: 0xffb316, paint: 0x292a2d, graphite: 0x030406 },
]

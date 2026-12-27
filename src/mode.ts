// Marked only by the local launcher or the packaged Android shell.
export const personal=document.documentElement.dataset.mybill==='personal'
export const phone=personal&&document.documentElement.dataset.device==='phone'
export const environment=personal?'本地账本 · 测试版':'本机测试版'

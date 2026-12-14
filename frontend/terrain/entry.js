const view=new URLSearchParams(location.search).get('view')
if (['momentum','profile','path','classic'].includes(view)) {
  import('./main.jsx')
} else {
  document.title='成交地形 3D · 日内'
  import('./flow/main.jsx')
}

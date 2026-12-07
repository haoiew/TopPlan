import { mount } from 'svelte'
import './app.css'
import './plan-workbench.css'
import App from './App.svelte'
import SettingsWindow from './lib/SettingsWindow.svelte'

const mode = new URLSearchParams(location.search).get('topplanMode')
const app = mount(mode === 'settings' ? SettingsWindow : App, {
  target: document.getElementById('app')!,
})

export default app

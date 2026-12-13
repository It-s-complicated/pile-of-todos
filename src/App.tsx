import { Loading } from 'solid-js'

import AppShell from './components/AppShell'
import { Router } from './router'
import './style.css'

export default function App() {
  return (
    <Router>
      {(props) => (
        <AppShell>
          <Loading>{props.children}</Loading>
        </AppShell>
      )}
    </Router>
  )
}

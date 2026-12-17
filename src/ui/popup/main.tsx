import { render } from 'preact';
import '../styles/modern-theme.css';
import { PopupApp } from './PopupApp';

render(<PopupApp />, document.getElementById('app')!);

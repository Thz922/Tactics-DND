import { createRoot } from 'react-dom/client';

import App from './App.tsx';
import './styles/index.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('#root not found');
}

// 不用 StrictMode：Phaser 的 Game 在开发态双挂载会重复创建画布并重复连接引擎。
createRoot(container).render(<App />);

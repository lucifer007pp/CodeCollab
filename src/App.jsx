import { BrowserRouter, Routes, Route } from 'react-router-dom';
import HomePage from './Components/Home.jsx';
import EditorPage from './Components/EditorPage.jsx';

function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/editor/:roomId" element={<EditorPage />} />
            </Routes>
        </BrowserRouter>
    );
}

export default App;
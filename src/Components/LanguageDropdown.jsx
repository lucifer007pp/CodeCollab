export default function LanguageDropdown({ selectedLanguage, onChange }) {
    const languages = [
        { value: 'javascript', label: 'JavaScript' },
        { value: 'python', label: 'Python' },
        { value: 'c', label: 'C' },
        { value: 'cpp', label: 'C++' }
    ];

    return (
        <select
            value={selectedLanguage}
            onChange={(e) => onChange(e.target.value)}
            className="px-3 py-1 border rounded bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
            {languages.map(lang => (
                <option key={lang.value} value={lang.value}>
                    {lang.label}
                </option>
            ))}
        </select>
    );
}
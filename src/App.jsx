import { useState, useEffect, useRef } from 'react';
import './App.css';

function App() {
  const [niche, setNiche] = useState('');
  const [location, setLocation] = useState('');
  const [limit, setLimit] = useState(10);

  const [status, setStatus] = useState('idle'); // idle, scraping, completed, failed
  const [logs, setLogs] = useState([]);
  const [results, setResults] = useState([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const eventSourceRef = useRef(null);
  const consoleEndRef = useRef(null);

  // Auto-scroll console logs to bottom
  useEffect(() => {
    if (consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs]);

  // Clean up EventSource on unmount
  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, []);

  const handleStartScraping = (e) => {
    e.preventDefault();
    if (!niche.trim() || !location.trim()) return;

    // Reset state
    setLogs([]);
    setResults([]);
    setCurrentPage(1);
    setStatus('scraping');

    // Close any existing connection
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const queryParams = new URLSearchParams({
      niche: niche.trim(),
      location: location.trim(),
      limit: limit.toString()
    });

    // Establish Server-Sent Events (SSE) connection
    const eventSource = new EventSource(`/api/scrape?${queryParams.toString()}`);
    eventSourceRef.current = eventSource;

    eventSource.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        const timestamp = new Date().toLocaleTimeString();
        const logMsg = {
          time: timestamp,
          type: payload.type,
          text: payload.message
        };

        setLogs((prev) => [...prev, logMsg]);

        if (payload.type === 'result' && payload.data) {
          setResults((prev) => [...prev, payload.data]);
        }

        if (payload.type === 'completed') {
          setStatus('completed');
          eventSource.close();
        }

        if (payload.type === 'error') {
          setStatus('failed');
          eventSource.close();
        }
      } catch (err) {
        console.error('Error parsing SSE data:', err);
      }
    };

    eventSource.onerror = (err) => {
      console.error('SSE Error:', err);
      setLogs((prev) => [
        ...prev,
        {
          time: new Date().toLocaleTimeString(),
          type: 'error',
          text: 'Connection to server lost or error occurred.'
        }
      ]);
      setStatus('failed');
      eventSource.close();
    };
  };

  const handleCancelScraping = () => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      setLogs((prev) => [
        ...prev,
        {
          time: new Date().toLocaleTimeString(),
          type: 'warning',
          text: 'Extraction cancelled by user.'
        }
      ]);
      setStatus('idle');
    }
  };

  // Export functions using secure Blobs
  const exportToCSV = () => {
    if (results.length === 0) return;
    const headers = ['Name', 'Address', 'Phone', 'Website', 'Email'];
    const rows = results.map(r => [
      r.name || '',
      r.address || '',
      r.phone || '',
      r.website || '',
      r.email || ''
    ]);

    const csvString = [
      headers.join(','),
      ...rows.map(e => e.map(val => `"${val.replace(/"/g, '""')}"`).join(','))
    ].join('\r\n');

    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeNiche = niche.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const safeLoc = location.toLowerCase().replace(/[^a-z0-9]/g, '_');
    link.setAttribute("href", url);
    link.setAttribute("download", `leads_${safeNiche}_${safeLoc}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const exportToJSON = () => {
    if (results.length === 0) return;
    const jsonString = JSON.stringify(results, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeNiche = niche.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const safeLoc = location.toLowerCase().replace(/[^a-z0-9]/g, '_');
    link.setAttribute("href", url);
    link.setAttribute("download", `leads_${safeNiche}_${safeLoc}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Local table search filtering
  const filteredResults = results.filter((item) => {
    const query = searchQuery.toLowerCase();
    return (
      item.name.toLowerCase().includes(query) ||
      item.address.toLowerCase().includes(query) ||
      item.phone.toLowerCase().includes(query) ||
      item.website.toLowerCase().includes(query) ||
      item.email.toLowerCase().includes(query)
    );
  });

  // Local pagination math
  const totalItems = filteredResults.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredResults.slice(indexOfFirstItem, indexOfLastItem);

  return (
    <>
      <header>
        <h1 className="dashboard-title">AetherLead Scraper</h1>
        <p className="dashboard-subtitle">Extract local business details, phone numbers, and websites then scan for contact emails</p>
      </header>

      <main>
        <div className="grid-container">
          {/* Form Panel */}
          <section className="glass-panel">
            <div className="panel-header">
              <h2>Scraper Settings</h2>
              <span className={`status-badge ${status}`}>
                {status === 'scraping' && <div className="spinner" />}
                {status}
              </span>
            </div>

            <form onSubmit={handleStartScraping}>
              <div className="form-group">
                <label className="form-label" htmlFor="niche-input">Niche / Business Type</label>
                <input
                  id="niche-input"
                  className="form-input"
                  type="text"
                  placeholder="e.g. Dentist, Coffee Shop, Gym"
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  disabled={status === 'scraping'}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="location-input">Location / Target Area</label>
                <input
                  id="location-input"
                  className="form-input"
                  type="text"
                  placeholder="e.g. Brooklyn NY, London, Paris"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  disabled={status === 'scraping'}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="limit-slider">Max Search Results</label>
                <div className="limit-slider-container">
                  <input
                    id="limit-slider"
                    className="limit-slider"
                    type="range"
                    min="1"
                    max="50"
                    value={limit}
                    onChange={(e) => setLimit(parseInt(e.target.value))}
                    disabled={status === 'scraping'}
                  />
                  <span className="limit-value">{limit}</span>
                </div>
              </div>

              {status === 'scraping' ? (
                <button type="button" className="btn-primary" onClick={handleCancelScraping} style={{ background: 'linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)', boxShadow: '0 4px 12px rgba(239, 68, 68, 0.25)' }}>
                  Stop Extraction
                </button>
              ) : (
                <button type="submit" className="btn-primary" disabled={!niche || !location}>
                  Start Lead Extraction
                </button>
              )}
            </form>
          </section>

          {/* Logs Panel */}
          <section className="glass-panel">
            <div className="panel-header">
              <h2>Execution Log</h2>
            </div>

            <div className="console-container">
              {logs.length === 0 ? (
                <div style={{ color: 'var(--c-text-dark)', fontStyle: 'italic', padding: '20px 0' }}>
                  Awaiting start trigger...
                </div>
              ) : (
                logs.map((log, index) => (
                  <div key={index} className={`console-line ${log.type}`}>
                    <span style={{ color: 'var(--c-text-dark)', marginRight: '8px' }}>[{log.time}]</span>
                    {log.text}
                  </div>
                ))
              )}
              <div ref={consoleEndRef} />
            </div>

            {status === 'scraping' && (
              <div className="progress-bar-track">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${Math.min(100, (results.length / limit) * 100)}%` }}
                />
              </div>
            )}
          </section>
        </div>

        {/* Results Panel */}
        <section className="glass-panel results-section">
          <div className="panel-header">
            <h2>Extracted Leads ({results.length})</h2>
          </div>

          <div className="results-toolbar">
            <div className="search-bar-container">
              <input
                id="search-input"
                className="form-input"
                type="text"
                placeholder="Search leads locally..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
            <div className="export-group">
              <button
                type="button"
                className="btn-secondary"
                onClick={exportToCSV}
                disabled={results.length === 0}
              >
                Export CSV
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={exportToJSON}
                disabled={results.length === 0}
              >
                Export JSON
              </button>
            </div>
          </div>

          <div className="table-wrapper">
            <table className="leads-table">
              <thead>
                <tr>
                  <th>Store Name</th>
                  <th>Address</th>
                  <th>Phone Number</th>
                  <th>Website</th>
                  <th>Email Address</th>
                </tr>
              </thead>
              <tbody>
                {currentItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="empty-state">
                      {searchQuery ? 'No matching leads found.' : 'No leads extracted yet. Enter niche & location above.'}
                    </td>
                  </tr>
                ) : (
                  currentItems.map((item, idx) => (
                    <tr key={idx}>
                      <td style={{ fontWeight: '600', color: 'var(--c-text-bright)' }}>{item.name}</td>
                      <td>{item.address || '-'}</td>
                      <td>{item.phone || '-'}</td>
                      <td>
                        {item.website ? (
                          <a href={item.website} className="link-out" target="_blank" rel="noopener noreferrer">
                            Visit Site ↗
                          </a>
                        ) : '-'}
                      </td>
                      <td>
                        {item.email ? (
                          <span className="badge-email">{item.email}</span>
                        ) : (
                          <span className="badge-no-email">Not Found</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="pagination">
              <div>
                Showing {indexOfFirstItem + 1} to {Math.min(indexOfLastItem, totalItems)} of {totalItems} entries
              </div>
              <div className="pagination-buttons">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </>
  );
}

export default App;

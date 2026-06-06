import express from 'express';
import cors from 'cors';
import puppeteer from 'puppeteer-extra';
import _StealthPlugin from 'puppeteer-extra-plugin-stealth';
import axios from 'axios';

const StealthPlugin = _StealthPlugin.default || _StealthPlugin;
puppeteer.use(StealthPlugin());

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Helper function to fetch page HTML
async function fetchHtml(url) {
  try {
    const response = await axios.get(url, {
      timeout: 8000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5'
      }
    });
    return response.data;
  } catch (error) {
    return null;
  }
}

// Helper to extract email addresses using regex
function findEmailsInHtml(html, emailSet) {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10}/g;
  let match;
  while ((match = emailRegex.exec(html)) !== null) {
    const email = match[0].toLowerCase();
    
    // Filter out image/font/script file extensions
    const isAsset = /\.(png|jpg|jpeg|gif|svg|webp|woff|woff2|ttf|eot|css|js|pdf|mp4|webm|zip|exe|tar)$/i.test(email);
    const isPlaceholder = email.includes('example.com') || email.includes('email.com') || email.includes('yourdomain.com') || email.includes('yoursite.com');
    
    if (!isAsset && !isPlaceholder) {
      emailSet.add(email);
    }
  }
}

// Helper to extract contact/about links from homepage
function getContactLinks(html, baseUrl) {
  const contactLinks = new Set();
  const hrefRegex = /href="([^"]+)"/gi;
  let match;
  
  while ((match = hrefRegex.exec(html)) !== null) {
    const url = match[1];
    const lowerUrl = url.toLowerCase();
    
    if (lowerUrl.includes('contact') || lowerUrl.includes('about') || lowerUrl.includes('support') || lowerUrl.includes('reach')) {
      try {
        const fullUrl = new URL(url, baseUrl).href;
        const baseDomain = new URL(baseUrl).hostname.replace('www.', '');
        const targetDomain = new URL(fullUrl).hostname.replace('www.', '');
        
        // Ensure we scrape same-domain links only
        if (baseDomain === targetDomain) {
          contactLinks.add(fullUrl);
        }
      } catch (e) {
        // ignore invalid urls
      }
    }
  }
  return Array.from(contactLinks).slice(0, 3);
}

// Scrape website for email addresses
async function extractEmailsFromWebsite(websiteUrl) {
  try {
    let targetUrl = websiteUrl;
    if (!/^https?:\/\//i.test(targetUrl)) {
      targetUrl = 'http://' + targetUrl;
    }

    const homepageHtml = await fetchHtml(targetUrl);
    if (!homepageHtml) return [];

    const emails = new Set();
    findEmailsInHtml(homepageHtml, emails);

    const contactPages = getContactLinks(homepageHtml, targetUrl);
    const fetchPromises = contactPages.map(url => fetchHtml(url));
    const pagesHtmls = await Promise.all(fetchPromises);
    
    for (const html of pagesHtmls) {
      if (html) {
        findEmailsInHtml(html, emails);
      }
    }

    return Array.from(emails);
  } catch (e) {
    return [];
  }
}

// SSE Route for Google Maps and Email scraping
app.get('/api/scrape', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendProgress = (type, message, data = null) => {
    res.write(`data: ${JSON.stringify({ type, message, data })}\n\n`);
  };

  const { niche, location, limit } = req.query;
  const maxResults = parseInt(limit, 10) || 10;

  if (!niche || !location) {
    sendProgress('error', 'Missing niche or location parameters.');
    res.end();
    return;
  }

  sendProgress('info', `Starting extraction for: "${niche}" in "${location}" (max: ${maxResults})`);
  
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-blink-features=AutomationControlled'
      ]
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(niche + ' ' + location)}`;
    sendProgress('info', `Navigating to search page...`);
    
    await page.goto(searchUrl, { waitUntil: 'networkidle2', timeout: 60000 });

    const currentUrl = page.url();
    let placeUrls = [];

    if (currentUrl.includes('/maps/place/')) {
      sendProgress('info', `Directly loaded business detail page.`);
      placeUrls.push(currentUrl);
    } else {
      sendProgress('info', `Waiting for results list feed to load...`);
      
      try {
        await page.waitForSelector('div[role="feed"]', { timeout: 15000 });
      } catch (e) {
        const linksCount = await page.evaluate(() => document.querySelectorAll('a[href*="/maps/place/"]').length);
        if (linksCount === 0) {
          throw new Error('No business listings found for this search.');
        }
      }

      sendProgress('info', `Scrolling results feed to load at least ${maxResults} businesses...`);
      
      placeUrls = await page.evaluate(async (max) => {
        const feed = document.querySelector('div[role="feed"]');
        if (!feed) {
          return Array.from(document.querySelectorAll('a[href*="/maps/place/"]')).map(a => a.href);
        }

        let urls = new Set();
        let previousCount = 0;
        let retries = 0;
        
        while (urls.size < max && retries < 15) {
          feed.scrollTo(0, feed.scrollHeight);
          await new Promise(r => setTimeout(r, 1200));
          
          const currentLinks = Array.from(feed.querySelectorAll('a[href*="/maps/place/"]')).map(a => a.href);
          currentLinks.forEach(url => urls.add(url));
          
          if (urls.size === previousCount) {
            retries++;
          } else {
            retries = 0;
            previousCount = urls.size;
          }

          if (feed.innerText.includes("You've reached the end of the list")) {
            break;
          }
        }
        
        return Array.from(urls).slice(0, max);
      }, maxResults);
    }

    sendProgress('info', `Successfully gathered ${placeUrls.length} business links. Processing details...`);

    const results = [];
    for (let i = 0; i < placeUrls.length; i++) {
      const url = placeUrls[i];
      sendProgress('info', `Fetching details for business ${i + 1} of ${placeUrls.length}...`);
      
      try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
        
        const details = await page.evaluate(() => {
          const nameEl = document.querySelector('h1');
          const name = nameEl ? nameEl.innerText.trim() : 'Unknown';

          const addressEl = document.querySelector('button[data-item-id="address"]');
          const address = addressEl ? addressEl.innerText.trim() : '';

          const phoneEl = document.querySelector('button[data-item-id^="phone:tel:"]');
          const phone = phoneEl ? phoneEl.innerText.trim() : '';

          const websiteEl = document.querySelector('a[data-item-id="authority"]');
          const website = websiteEl ? websiteEl.href : '';

          return { name, address, phone, website };
        });

        details.email = '';

        if (details.website) {
          sendProgress('info', `Scanning website for emails: ${details.website}...`);
          const emails = await extractEmailsFromWebsite(details.website);
          if (emails && emails.length > 0) {
            details.email = emails.join(', ');
            sendProgress('info', `Found email(s) for "${details.name}": ${details.email}`);
          } else {
            sendProgress('info', `No email found on "${details.website}".`);
          }
        }

        results.push(details);
        sendProgress('result', `Scraped: ${details.name}`, details);

      } catch (err) {
        sendProgress('info', `Skipped business ${i + 1} due to error: ${err.message}`);
      }
    }

    sendProgress('completed', `Job finished. Extracted data for ${results.length} stores.`, results);

  } catch (error) {
    sendProgress('error', `Extraction failed: ${error.message}`);
  } finally {
    if (browser) {
      await browser.close();
    }
    res.end();
  }
});

app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});

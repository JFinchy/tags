/**
 * Domain to Emoji Mapping for Prominent Websites
 * 
 * This file maps domain names to appropriate emojis for visual representation
 * in the tab manager interface. Organized by category for maintainability.
 * 
 * File size estimate: ~200 entries = ~6-8KB (very lightweight)
 */

export interface DomainEmojiMapping {
  [domain: string]: string;
}

// Social Media & Communication
const socialMedia: DomainEmojiMapping = {
  'facebook.com': '📘',
  'instagram.com': '📷',
  'twitter.com': '🐦',
  'x.com': '✖️',
  'linkedin.com': '💼',
  'tiktok.com': '🎵',
  'snapchat.com': '👻',
  'pinterest.com': '📌',
  'reddit.com': '🔴',
  'discord.com': '💬',
  'slack.com': '💬',
  'telegram.org': '✈️',
  'whatsapp.com': '💚',
  'zoom.us': '📹',
  'teams.microsoft.com': '👥',
};

// Development & Code
const development: DomainEmojiMapping = {
  'github.com': '🔧',
  'gitlab.com': '🦊',
  'bitbucket.org': '🪣',
  'stackoverflow.com': '🤔',
  'codepen.io': '✏️',
  'replit.com': '🔄',
  'codesandbox.io': '📦',
  'vercel.com': '▲',
  'netlify.com': '🌐',
  'heroku.com': '💜',
  'aws.amazon.com': '☁️',
  'console.cloud.google.com': '☁️',
  'azure.microsoft.com': '☁️',
  'docker.com': '🐳',
  'npm.org': '📦',
  'pypi.org': '🐍',
};

// Productivity & Work
const productivity: DomainEmojiMapping = {
  'gmail.com': '📧',
  'outlook.com': '📧',
  'calendar.google.com': '📅',
  'outlook.office.com': '📅',
  'notion.so': '📝',
  'obsidian.md': '🧠',
  'evernote.com': '🐘',
  'onenote.com': '📔',
  'trello.com': '📋',
  'asana.com': '✅',
  'monday.com': '📊',
  'linear.app': '📋',
  'jira.atlassian.com': '🎫',
  'confluence.atlassian.com': '📚',
  'docs.google.com': '📄',
  'sheets.google.com': '📊',
  'slides.google.com': '📽️',
  'office.com': '📄',
  'onedrive.com': '☁️',
  'dropbox.com': '📦',
  'drive.google.com': '💾',
  'icloud.com': '☁️',
};

// Design & Creative
const design: DomainEmojiMapping = {
  'figma.com': '🎨',
  'sketch.com': '💎',
  'adobe.com': '🅰️',
  'canva.com': '🖌️',
  'behance.net': '🎭',
  'dribbble.com': '🏀',
  'unsplash.com': '📸',
  'pexels.com': '📸',
  'shutterstock.com': '📸',
  'pixabay.com': '🖼️',
};

// Entertainment & Media
const entertainment: DomainEmojiMapping = {
  'youtube.com': '🎬',
  'netflix.com': '🎬',
  'hulu.com': '📺',
  'disney.com': '🏰',
  'twitch.tv': '🎮',
  'spotify.com': '🎵',
  'apple.com': '🍎',
  'music.apple.com': '🎵',
  'soundcloud.com': '🔊',
  'podcasts.apple.com': '🎙️',
  'audible.com': '🎧',
  'kindle.amazon.com': '📚',
  'goodreads.com': '📖',
};

// E-commerce & Shopping
const ecommerce: DomainEmojiMapping = {
  'amazon.com': '📦',
  'ebay.com': '🛒',
  'etsy.com': '🎨',
  'shopify.com': '🛍️',
  'walmart.com': '🛒',
  'target.com': '🎯',
  'bestbuy.com': '🔌',
  'aliexpress.com': '🛒',
  'alibaba.com': '🏭',
};

// News & Information
const news: DomainEmojiMapping = {
  'cnn.com': '📰',
  'bbc.com': '📺',
  'nytimes.com': '📰',
  'washingtonpost.com': '📰',
  'reuters.com': '📰',
  'ap.org': '📰',
  'wikipedia.org': '📚',
  'medium.com': '📝',
  'hackernews.com': '🔶',
  'techcrunch.com': '💻',
  'wired.com': '🔌',
  'theverge.com': '📱',
};

// Finance & Banking
const finance: DomainEmojiMapping = {
  'paypal.com': '💳',
  'stripe.com': '💳',
  'coinbase.com': '₿',
  'binance.com': '₿',
  'robinhood.com': '📈',
  'tdameritrade.com': '📊',
  'chase.com': '🏦',
  'bankofamerica.com': '🏦',
  'wellsfargo.com': '🏦',
  'mint.com': '💰',
};

// Education & Learning
const education: DomainEmojiMapping = {
  'coursera.org': '🎓',
  'udemy.com': '📚',
  'khan.academy.org': '🧮',
  'edx.org': '🎓',
  'pluralsight.com': '💻',
  'lynda.com': '🎯',
  'skillshare.com': '🎨',
  'codecademy.com': '💻',
  'freecodecamp.org': '💻',
  'duolingo.com': '🦜',
};

// Search & Browsers
const search: DomainEmojiMapping = {
  'google.com': '🔍',
  'bing.com': '🔍',
  'duckduckgo.com': '🦆',
  'yahoo.com': '🔍',
  'startpage.com': '🔒',
};

// Travel & Maps
const travel: DomainEmojiMapping = {
  'maps.google.com': '🗺️',
  'uber.com': '🚗',
  'lyft.com': '🚗',
  'airbnb.com': '🏠',
  'booking.com': '🏨',
  'expedia.com': '✈️',
  'kayak.com': '✈️',
  'tripadvisor.com': '🧳',
};

// Food & Delivery
const food: DomainEmojiMapping = {
  'doordash.com': '🍕',
  'ubereats.com': '🍔',
  'grubhub.com': '🥡',
  'postmates.com': '📦',
  'yelp.com': '⭐',
  'opentable.com': '🍽️',
};

// Development Documentation
const docs: DomainEmojiMapping = {
  'developer.mozilla.org': '📖',
  'w3schools.com': '📚',
  'react.dev': '⚛️',
  'nodejs.org': '💚',
  'python.org': '🐍',
  'php.net': '🐘',
  'ruby-lang.org': '💎',
  'golang.org': '🐹',
  'rust-lang.org': '🦀',
  'swift.org': '🐦',
  'kotlin.org': '🟣',
};

// Combine all mappings
export const domainEmojis: DomainEmojiMapping = {
  ...socialMedia,
  ...development,
  ...productivity,
  ...design,
  ...entertainment,
  ...ecommerce,
  ...news,
  ...finance,
  ...education,
  ...search,
  ...travel,
  ...food,
  ...docs,
};

// Fallback emojis for common patterns
export const domainPatterns: Array<{pattern: RegExp, emoji: string}> = [
  { pattern: /\.edu$/, emoji: '🎓' },
  { pattern: /\.gov$/, emoji: '🏛️' },
  { pattern: /\.org$/, emoji: '🌐' },
  { pattern: /\.mil$/, emoji: '🪖' },
  { pattern: /localhost/, emoji: '🏠' },
  { pattern: /127\.0\.0\.1/, emoji: '🏠' },
  { pattern: /192\.168\./, emoji: '🏠' },
  { pattern: /\.dev$/, emoji: '⚡' },
  { pattern: /api\./, emoji: '🔌' },
  { pattern: /admin\./, emoji: '⚙️' },
  { pattern: /blog\./, emoji: '📝' },
  { pattern: /shop\./, emoji: '🛍️' },
  { pattern: /store\./, emoji: '🏪' },
  { pattern: /mail\./, emoji: '📧' },
  { pattern: /news\./, emoji: '📰' },
];

// Default emoji for unknown domains
export const DEFAULT_EMOJI = '🌐';

/**
 * Get emoji for a given domain or URL
 * @param urlOrDomain - Full URL or just domain name
 * @returns Appropriate emoji or default
 */
export function getDomainEmoji(urlOrDomain: string): string {
  try {
    // Extract domain from URL if full URL is provided
    let domain: string;
    if (urlOrDomain.includes('://')) {
      domain = new URL(urlOrDomain).hostname;
    } else {
      domain = urlOrDomain;
    }
    
    // Remove www. prefix
    domain = domain.replace(/^www\./, '');
    
    // Check exact domain match first
    if (domainEmojis[domain]) {
      return domainEmojis[domain];
    }
    
    // Check parent domains (e.g., subdomain.github.com -> github.com)
    const parts = domain.split('.');
    if (parts.length > 2) {
      const parentDomain = parts.slice(-2).join('.');
      if (domainEmojis[parentDomain]) {
        return domainEmojis[parentDomain];
      }
    }
    
    // Check patterns (TLD-based, subdomain patterns, etc.)
    for (const {pattern, emoji} of domainPatterns) {
      if (pattern.test(domain)) {
        return emoji;
      }
    }
    
    return DEFAULT_EMOJI;
  } catch (error) {
    return DEFAULT_EMOJI;
  }
}

/**
 * Get all domains that have emoji mappings
 * Useful for autocomplete or suggestion features
 */
export function getAllMappedDomains(): string[] {
  return Object.keys(domainEmojis).sort();
}

/**
 * Statistics about the mapping
 */
export const MAPPING_STATS = {
  totalDomains: Object.keys(domainEmojis).length,
  categories: {
    socialMedia: Object.keys(socialMedia).length,
    development: Object.keys(development).length,
    productivity: Object.keys(productivity).length,
    design: Object.keys(design).length,
    entertainment: Object.keys(entertainment).length,
    ecommerce: Object.keys(ecommerce).length,
    news: Object.keys(news).length,
    finance: Object.keys(finance).length,
    education: Object.keys(education).length,
    search: Object.keys(search).length,
    travel: Object.keys(travel).length,
    food: Object.keys(food).length,
    docs: Object.keys(docs).length,
  },
  estimatedFileSize: '~8KB',
};
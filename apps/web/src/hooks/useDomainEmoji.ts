import { useMemo } from 'react';
import { getDomainEmoji, getAllMappedDomains, MAPPING_STATS } from '../utils/domain-emojis';

/**
 * React hook for getting domain emojis
 * Provides memoized emoji resolution and utility functions
 */
export function useDomainEmoji() {
  const getEmoji = useMemo(() => getDomainEmoji, []);
  
  const getAllDomains = useMemo(() => getAllMappedDomains, []);
  
  const stats = useMemo(() => MAPPING_STATS, []);
  
  /**
   * Get emoji for a URL or domain with memoization
   */
  const getEmojiForUrl = useMemo(() => {
    const cache = new Map<string, string>();
    
    return (urlOrDomain: string): string => {
      if (cache.has(urlOrDomain)) {
        return cache.get(urlOrDomain)!;
      }
      
      const emoji = getEmoji(urlOrDomain);
      cache.set(urlOrDomain, emoji);
      return emoji;
    };
  }, [getEmoji]);
  
  /**
   * Get emojis for multiple URLs/domains at once
   */
  const getEmojisForUrls = useMemo(() => {
    return (urlsOrDomains: string[]): string[] => {
      return urlsOrDomains.map(url => getEmojiForUrl(url));
    };
  }, [getEmojiForUrl]);
  
  /**
   * Check if a domain has a specific emoji mapping
   */
  const hasMappingForDomain = useMemo(() => {
    return (urlOrDomain: string): boolean => {
      const emoji = getEmojiForUrl(urlOrDomain);
      return emoji !== '🌐'; // Not the default emoji
    };
  }, [getEmojiForUrl]);
  
  return {
    getEmoji: getEmojiForUrl,
    getEmojis: getEmojisForUrls,
    hasMapping: hasMappingForDomain,
    getAllDomains,
    stats,
  };
}

/**
 * Simple utility hook that just returns the getDomainEmoji function
 * Use this if you don't need the additional features
 */
export function useSimpleDomainEmoji() {
  return useMemo(() => getDomainEmoji, []);
}
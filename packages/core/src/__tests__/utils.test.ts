// Tests for utility functions

import { describe, it, expect, vi } from 'vitest';
import { faker } from '@faker-js/faker';
import {
  formatTime,
  timeAgo,
  getDurationString,
  slugify,
  sanitizeString,
  truncate,
  fuzzyMatch,
  debounce,
  throttle,
  memoize,
  isValidUrl,
  extractDomain,
  isHexColor,
  generateTagColor,
  getContrastColor,
  generateId,
  generateShortId,
  unique,
  groupBy,
  sortBy,
  delay,
  retry,
} from '../utils/index.js';

describe('Date/Time Utilities', () => {
  describe('formatTime', () => {
    it('should format today with time', () => {
      const today = new Date();
      const result = formatTime(today, { includeTime: true });
      expect(result).toContain('Today');
      expect(result).toMatch(/\d{1,2}:\d{2}/);
    });

    it('should format today without time', () => {
      const today = new Date();
      const result = formatTime(today);
      expect(result).toBe('Today');
    });

    it('should format yesterday', () => {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const result = formatTime(yesterday);
      expect(result).toBe('Yesterday');
    });

    it('should format relative time', () => {
      const date = new Date();
      date.setMinutes(date.getMinutes() - 30);
      const result = formatTime(date, { relative: true });
      expect(result).toContain('ago');
    });
  });

  describe('timeAgo', () => {
    it('should return "Just now" for very recent dates', () => {
      const now = new Date();
      const result = timeAgo(now);
      expect(result).toBe('Just now');
    });

    it('should return minutes ago', () => {
      const date = new Date();
      date.setMinutes(date.getMinutes() - 30);
      const result = timeAgo(date);
      expect(result).toBe('30m ago');
    });

    it('should return hours ago', () => {
      const date = new Date();
      date.setHours(date.getHours() - 2);
      const result = timeAgo(date);
      expect(result).toBe('2h ago');
    });

    it('should return days ago', () => {
      const date = new Date();
      date.setDate(date.getDate() - 3);
      const result = timeAgo(date);
      expect(result).toBe('3d ago');
    });
  });

  describe('getDurationString', () => {
    it('should format seconds', () => {
      expect(getDurationString(30000)).toBe('30s');
    });

    it('should format minutes and seconds', () => {
      expect(getDurationString(90000)).toBe('1m 30s');
    });

    it('should format hours and minutes', () => {
      expect(getDurationString(3900000)).toBe('1h 5m');
    });

    it('should format days and hours', () => {
      expect(getDurationString(90000000)).toBe('1d 1h');
    });
  });
});

describe('String Utilities', () => {
  describe('slugify', () => {
    it('should convert text to slug', () => {
      expect(slugify('Hello World!')).toBe('hello-world');
    });

    it('should handle special characters', () => {
      expect(slugify('Test @#$ String')).toBe('test-string');
    });

    it('should handle multiple spaces', () => {
      expect(slugify('  Multiple   Spaces  ')).toBe('multiple-spaces');
    });

    it('should remove leading and trailing hyphens', () => {
      expect(slugify('---test---')).toBe('test');
    });
  });

  describe('sanitizeString', () => {
    it('should remove HTML tags', () => {
      expect(sanitizeString('<script>alert("xss")</script>')).toBe('scriptalert("xss")/script');
    });

    it('should remove javascript protocols', () => {
      expect(sanitizeString('javascript:alert("xss")')).toBe('alert("xss")');
    });

    it('should trim whitespace', () => {
      expect(sanitizeString('  test  ')).toBe('test');
    });
  });

  describe('truncate', () => {
    it('should truncate long strings', () => {
      const longString = 'This is a very long string that should be truncated';
      expect(truncate(longString, 20)).toBe('This is a very lo...');
    });

    it('should not truncate short strings', () => {
      expect(truncate('Short', 20)).toBe('Short');
    });

    it('should use custom ellipsis', () => {
      expect(truncate('Long string', 5, '***')).toBe('Lo***');
    });
  });

  describe('fuzzyMatch', () => {
    it('should match exact substrings', () => {
      expect(fuzzyMatch('test', 'testing')).toBe(true);
    });

    it('should match similar strings', () => {
      expect(fuzzyMatch('github', 'gitub')).toBe(true);
    });

    it('should reject very different strings', () => {
      expect(fuzzyMatch('hello', 'world')).toBe(false);
    });

    it('should respect threshold', () => {
      expect(fuzzyMatch('test', 'best', 0.9)).toBe(false);
      expect(fuzzyMatch('test', 'best', 0.5)).toBe(true);
    });
  });
});

describe('Performance Utilities', () => {
  describe('debounce', () => {
    it('should debounce function calls', async () => {
      const mockFn = vi.fn();
      const debouncedFn = debounce(mockFn, 100);

      debouncedFn();
      debouncedFn();
      debouncedFn();

      expect(mockFn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(100);
      expect(mockFn).toHaveBeenCalledTimes(1);
    });

    it('should pass arguments correctly', async () => {
      const mockFn = vi.fn();
      const debouncedFn = debounce(mockFn, 100);

      debouncedFn('arg1', 'arg2');
      vi.advanceTimersByTime(100);

      expect(mockFn).toHaveBeenCalledWith('arg1', 'arg2');
    });
  });

  describe('throttle', () => {
    it('should throttle function calls', () => {
      const mockFn = vi.fn();
      const throttledFn = throttle(mockFn, 100);

      throttledFn();
      throttledFn();
      throttledFn();

      expect(mockFn).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(100);
      throttledFn();

      expect(mockFn).toHaveBeenCalledTimes(2);
    });
  });

  describe('memoize', () => {
    it('should cache function results', () => {
      const expensiveFn = vi.fn((x: number) => x * 2);
      const memoizedFn = memoize(expensiveFn);

      expect(memoizedFn(5)).toBe(10);
      expect(memoizedFn(5)).toBe(10);
      expect(expensiveFn).toHaveBeenCalledTimes(1);
    });

    it('should use custom key generator', () => {
      const fn = vi.fn((obj: { id: number }) => obj.id * 2);
      const memoizedFn = memoize(fn, (obj) => obj.id.toString());

      const obj1 = { id: 1 };
      const obj2 = { id: 1 };

      expect(memoizedFn(obj1)).toBe(2);
      expect(memoizedFn(obj2)).toBe(2);
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });
});

describe('Validation Utilities', () => {
  describe('isValidUrl', () => {
    it('should validate correct URLs', () => {
      expect(isValidUrl('https://example.com')).toBe(true);
      expect(isValidUrl('http://localhost:3000')).toBe(true);
      expect(isValidUrl('ftp://files.example.com')).toBe(true);
    });

    it('should reject invalid URLs', () => {
      expect(isValidUrl('not a url')).toBe(false);
      expect(isValidUrl('http://')).toBe(false);
      expect(isValidUrl('')).toBe(false);
    });
  });

  describe('extractDomain', () => {
    it('should extract domain from URLs', () => {
      expect(extractDomain('https://github.com/user/repo')).toBe('github.com');
      expect(extractDomain('http://localhost:3000/path')).toBe('localhost');
    });

    it('should return empty string for invalid URLs', () => {
      expect(extractDomain('not a url')).toBe('');
    });
  });

  describe('isHexColor', () => {
    it('should validate hex colors', () => {
      expect(isHexColor('#ff0000')).toBe(true);
      expect(isHexColor('#F00')).toBe(true);
      expect(isHexColor('#123ABC')).toBe(true);
    });

    it('should reject invalid hex colors', () => {
      expect(isHexColor('red')).toBe(false);
      expect(isHexColor('#gg0000')).toBe(false);
      expect(isHexColor('ff0000')).toBe(false);
    });
  });
});

describe('Color Utilities', () => {
  describe('generateTagColor', () => {
    it('should generate valid hex colors', () => {
      const color = generateTagColor();
      expect(isHexColor(color)).toBe(true);
    });

    it('should generate different colors', () => {
      const colors = Array.from({ length: 10 }, () => generateTagColor());
      const uniqueColors = new Set(colors);
      expect(uniqueColors.size).toBeGreaterThan(1);
    });
  });

  describe('getContrastColor', () => {
    it('should return white for dark colors', () => {
      expect(getContrastColor('#000000')).toBe('#ffffff');
    });

    it('should return black for light colors', () => {
      expect(getContrastColor('#ffffff')).toBe('#000000');
    });

    it('should handle invalid colors', () => {
      expect(getContrastColor('invalid')).toBe('#000000');
    });
  });
});

describe('ID Generation', () => {
  describe('generateId', () => {
    it('should generate unique IDs', () => {
      const id1 = generateId();
      const id2 = generateId();
      expect(id1).not.toBe(id2);
    });

    it('should include prefix when provided', () => {
      const id = generateId('test');
      expect(id).toMatch(/^test_/);
    });

    it('should generate IDs without prefix', () => {
      const id = generateId();
      expect(id).not.toMatch(/^test_/);
    });
  });

  describe('generateShortId', () => {
    it('should generate short IDs', () => {
      const id = generateShortId();
      expect(id).toHaveLength(8);
    });

    it('should generate unique short IDs', () => {
      const ids = Array.from({ length: 100 }, () => generateShortId());
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(100);
    });
  });
});

describe('Array Utilities', () => {
  describe('unique', () => {
    it('should remove duplicates', () => {
      expect(unique([1, 2, 2, 3, 3, 3])).toEqual([1, 2, 3]);
    });

    it('should work with strings', () => {
      expect(unique(['a', 'b', 'a', 'c'])).toEqual(['a', 'b', 'c']);
    });

    it('should work with empty arrays', () => {
      expect(unique([])).toEqual([]);
    });
  });

  describe('groupBy', () => {
    it('should group items by key', () => {
      const items = [
        { type: 'fruit', name: 'apple' },
        { type: 'vegetable', name: 'carrot' },
        { type: 'fruit', name: 'banana' },
      ];

      const grouped = groupBy(items, item => item.type);

      expect(grouped).toEqual({
        fruit: [
          { type: 'fruit', name: 'apple' },
          { type: 'fruit', name: 'banana' },
        ],
        vegetable: [
          { type: 'vegetable', name: 'carrot' },
        ],
      });
    });
  });

  describe('sortBy', () => {
    it('should sort by key ascending', () => {
      const items = [{ value: 3 }, { value: 1 }, { value: 2 }];
      const sorted = sortBy(items, item => item.value);
      expect(sorted).toEqual([{ value: 1 }, { value: 2 }, { value: 3 }]);
    });

    it('should sort by key descending', () => {
      const items = [{ value: 1 }, { value: 3 }, { value: 2 }];
      const sorted = sortBy(items, item => item.value, 'desc');
      expect(sorted).toEqual([{ value: 3 }, { value: 2 }, { value: 1 }]);
    });
  });
});

describe('Async Utilities', () => {
  describe('delay', () => {
    it('should delay execution', async () => {
      vi.useRealTimers(); // Use real timers for this specific test
      
      const start = Date.now();
      await delay(50); // Reduced delay for faster tests
      const end = Date.now();
      expect(end - start).toBeGreaterThanOrEqual(45); // Allow some tolerance
      
      vi.useFakeTimers(); // Restore fake timers
    }, 1000); // 1 second timeout
  });

  describe('retry', () => {
    it('should retry failed operations', async () => {
      vi.useRealTimers(); // Use real timers for retry logic
      
      let attempts = 0;
      const failingFn = async () => {
        attempts++;
        if (attempts < 3) {
          throw new Error('Failed');
        }
        return 'success';
      };

      const result = await retry(failingFn, 3, 1);
      expect(result).toBe('success');
      expect(attempts).toBe(3);
      
      vi.useFakeTimers(); // Restore fake timers
    }, 1000);

    it('should throw after max attempts', async () => {
      vi.useRealTimers(); // Use real timers for retry logic
      
      const alwaysFailingFn = async () => {
        throw new Error('Always fails');
      };

      await expect(retry(alwaysFailingFn, 2, 1)).rejects.toThrow('Always fails');
      
      vi.useFakeTimers(); // Restore fake timers
    }, 1000);
  });
});
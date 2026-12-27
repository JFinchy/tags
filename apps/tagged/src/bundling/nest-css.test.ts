import { describe, expect, it } from 'vitest';
import { nestScope } from './nest-css';

describe('nestScope', () => {
  it('joins neighbours in their order, and leaves what stands between them', () => {
    expect(
      nestScope(
        '.tagged-next .a{x:1}.tagged-next .b:hover,.tagged-next .c>d{y:2}.tagged-next[data-theme=dark]{--b:3}.tagged-next .a{x:4}'
      )
    ).toBe(
      '.tagged-next{.a{x:1}.b:hover,.c>d{y:2}}.tagged-next[data-theme=dark]{--b:3}.tagged-next{.a{x:4}}'
    );
  });

  it('leaves other rules, at-rules and mixed or tricky selectors as they are', () => {
    for (const css of [
      '',
      '.old .a{x:1}',
      '.tagged-next-popover{x:1}',
      '.tagged-next{x:1}',
      '@import "a;b";.x{y:1}',
      '@media (max-width: 9px){.tagged-next .a{x:1}}',
      '@keyframes k{0%{x:1}to{x:2}}',
      '.tagged-next .a,.other{x:1}',
      '.tagged-next .a:is(.b,.c){x:1}',
      '.tagged-next [title="a,b{}"]{x:1}',
      '.tagged-next[data-theme=light] .a{x:1}',
    ]) {
      expect(nestScope(css), css).toBe(css);
    }
  });

  it('is not fooled by braces in strings and addresses', () => {
    const odd = '.tagged-next .a{content:"}";b:url(data:x,{\'};)}.tagged-next .b{c:"\\"}"}';
    expect(nestScope(odd)).toBe('.tagged-next{.a{content:"}";b:url(data:x,{\'};)}.b{c:"\\"}"}}');
  });
});

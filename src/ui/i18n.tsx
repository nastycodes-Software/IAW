import { Fragment, type ReactNode } from 'react';
import { t } from '../shared/i18n';

/** Translates a string whose {placeholders} are React nodes, for example a keyboard key inside a sentence. */
export function tr(text: string, nodes: Record<string, ReactNode>): ReactNode {
  return t(text)
    .split(/(\{\w+\})/)
    .map((part, i) => {
      const key = /^\{(\w+)\}$/.exec(part)?.[1];
      return <Fragment key={i}>{key !== undefined && key in nodes ? nodes[key] : part}</Fragment>;
    });
}

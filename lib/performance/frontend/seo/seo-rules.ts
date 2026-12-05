// SEO rules for frontend projects: the route head (title, description, robots) and server-rendered
// content. Each runs once per file; frontend-navigation-without-link runs per JSX element from the
// frontend node walk.
import type { PerformanceRuleContext } from '../../../shared/types.js';
import type { SourceFile } from 'typescript';
import { checkClientFetchedContent } from './client-fetched-content.js';
import { checkRouteMetadata } from './route-metadata.js';
import { checkSitewideNoindex } from './sitewide-noindex.js';

function checkSeoFile(sourceFile: SourceFile, context: PerformanceRuleContext): void {
  checkRouteMetadata(sourceFile, context);
  checkSitewideNoindex(sourceFile, context);
  checkClientFetchedContent(sourceFile, context);
}

export { checkSeoFile };

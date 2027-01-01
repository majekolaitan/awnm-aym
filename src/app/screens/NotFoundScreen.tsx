import { LinkButton } from '../components/Button';
import { AppHeader } from '../components/Nav';
import { EmptyState } from '../components/States';

export function NotFoundScreen() {
  return (
    <div>
      <AppHeader backHref="/" title="Page not found" headingLevel="h1" />
      <div class="container-reading stack-4">
        <EmptyState
          icon="search"
          message="We could not find that page. The link may be mistyped or moved."
        />
        <div class="row-wrap">
          <LinkButton href="/" variant="primary">Open Calendar</LinkButton>
          <LinkButton href="/discover" variant="secondary">Discover events</LinkButton>
        </div>
      </div>
    </div>
  );
}
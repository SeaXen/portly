import React, { useCallback, useMemo, useState } from 'react';
import type { AppItem, Category, ConflictItem } from '../types';
import { AppCard, type InspectorTab } from './AppCard';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';

const PINNED_SECTION_ID = '__pinned__';
const UNCATEGORIZED_SECTION_ID = '__uncategorized__';

export interface HomeViewProps {
  apps: AppItem[];
  allApps?: AppItem[];
  categories: Category[];
  conflicts?: ConflictItem[];
  dockerAvailable?: boolean;
  dockerMessage?: string;
  onDismissDockerWarning?: () => void;
  initialLoading?: boolean;
  readOnly?: boolean;
  safeMode?: boolean;
  density?: 'comfy' | 'compact';
  onDensityChange?: (density: 'comfy' | 'compact') => void;
  hasActiveFilters?: boolean;
  sourceFilter?: string;
  statusFilter?: string;
  categoryFilter?: string;
  visibleFields?: Record<string, boolean>;
  onSourceFilterChange?: (source: string) => void;
  onStatusFilterChange?: (status: string) => void;
  onResetFilters?: () => void;
  onTogglePin: (app: AppItem) => void;
  onStartStop?: (app: AppItem, action: 'start' | 'stop') => void;
  onUnlockAndRun?: (label: string, fn: () => void) => void;
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  onSelectNav: (nav: string) => void;
  onReorderApps: (orderedIds: string[]) => void;
  onMoveCategory: (appId: string, categoryId: string) => void;
  onAddApp?: () => void;
}

interface DragState {
  appId: string;
  sourceSection: string;
  pinned: boolean;
}

function reorderIdList(ids: string[], sourceId: string, targetId: string): string[] | null {
  const fromIdx = ids.indexOf(sourceId);
  const toIdx = ids.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return null;
  const next = [...ids];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

const SectionChevron: React.FC<{ collapsed: boolean }> = ({ collapsed }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    style={{
      transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
      transition: 'transform var(--duration-fast) var(--ease-studio)',
    }}
  >
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

export const HomeView: React.FC<HomeViewProps> = ({
  apps,
  allApps,
  categories,
  conflicts = [],
  dockerAvailable = true,
  dockerMessage = '',
  onDismissDockerWarning,
  initialLoading = false,
  readOnly = false,
  safeMode = false,
  density: controlledDensity,
  onDensityChange,
  hasActiveFilters = false,
  sourceFilter: controlledSource,
  statusFilter: controlledStatus,
  categoryFilter = '',
  visibleFields,
  onSourceFilterChange,
  onStatusFilterChange,
  onResetFilters,
  onTogglePin,
  onStartStop,
  onUnlockAndRun,
  onOpenDetail,
  onSelectNav,
  onReorderApps,
  onMoveCategory,
  onAddApp,
}) => {
  const [localSource, setLocalSource] = useState('');
  const [localStatus, setLocalStatus] = useState('');
  const [localDensity, setLocalDensity] = useState<'comfy' | 'compact'>('comfy');
  const [showZeroPort, setShowZeroPort] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTargetCardId, setDropTargetCardId] = useState<string | null>(null);
  const [dropTargetSection, setDropTargetSection] = useState<string | null>(null);

  const isSourceControlled = onSourceFilterChange !== undefined;
  const isStatusControlled = onStatusFilterChange !== undefined;
  const activeSource = isSourceControlled ? (controlledSource ?? '') : localSource;
  const activeStatus = isStatusControlled ? (controlledStatus ?? '') : localStatus;
  const activeDensity = controlledDensity ?? localDensity;

  const setSource = useCallback(
    (val: string) => {
      if (onSourceFilterChange) onSourceFilterChange(val);
      else setLocalSource(val);
    },
    [onSourceFilterChange],
  );

  const setStatus = useCallback(
    (val: string) => {
      if (onStatusFilterChange) onStatusFilterChange(val);
      else setLocalStatus(val);
    },
    [onStatusFilterChange],
  );

  const handleDensityChange = useCallback(
    (next: 'comfy' | 'compact') => {
      if (onDensityChange) onDensityChange(next);
      else setLocalDensity(next);
    },
    [onDensityChange],
  );

  const handleSelectQuickPill = useCallback(
    (pill: 'all' | 'running' | 'docker' | 'host' | 'custom') => {
      if (pill === 'all') {
        setSource('');
        setStatus('');
        return;
      }
      if (pill === 'running') {
        setSource('');
        setStatus(activeStatus === 'up' ? '' : 'up');
        return;
      }
      setStatus('');
      setSource(activeSource === pill ? '' : pill);
    },
    [activeSource, activeStatus, setSource, setStatus],
  );

  const handleResetAllFilters = useCallback(() => {
    setLocalSource('');
    setLocalStatus('');
    onResetFilters?.();
  }, [onResetFilters]);

  const toggleSection = useCallback((sectionId: string) => {
    setCollapsedSections((prev) => ({ ...prev, [sectionId]: !prev[sectionId] }));
  }, []);

  const zeroPortCount = useMemo(
    () => apps.filter((a) => (a.port ?? 0) <= 0 && !a.pinned).length,
    [apps],
  );

  // Apply uncontrolled local pill filters if the caller passed unfiltered apps without handlers
  const displayedApps = useMemo(() => {
    let list = apps;
    if (!showZeroPort) {
      list = list.filter((a) => (a.port ?? 0) > 0 || a.pinned);
    }
    if (!isSourceControlled && localSource) {
      list = list.filter((a) => a.source.toLowerCase() === localSource);
    }
    if (!isStatusControlled && localStatus) {
      list = list.filter((a) => a.status.toLowerCase() === localStatus);
    }
    return list;
  }, [apps, showZeroPort, isSourceControlled, isStatusControlled, localSource, localStatus]);

  const effectiveHasFilters = Boolean(
    hasActiveFilters || activeSource || activeStatus || categoryFilter,
  );

  // Attention Strip diagnostics (uses allApps when supplied so alerts stay visible)
  const attention = useMemo(() => {
    const scope = allApps ?? apps;
    const conflictCount =
      conflicts.length > 0
        ? conflicts.length
        : scope.filter((a) => a.status === 'conflict').length;
    const tlsExpired = scope.filter((a) => Boolean(a.tls_expired));
    const tlsExpiring = scope.filter(
      (a) =>
        !a.tls_expired &&
        typeof a.tls_days_remaining === 'number' &&
        a.tls_days_remaining <= 30,
    );
    const downPinned = scope.filter((a) => a.pinned && a.status === 'down');
    const dockerDown = dockerAvailable === false;

    const hasAny =
      conflictCount > 0 ||
      tlsExpired.length > 0 ||
      tlsExpiring.length > 0 ||
      downPinned.length > 0 ||
      dockerDown;

    if (!hasAny) return null;

    const parts: string[] = [];
    if (dockerDown) {
      parts.push(
        dockerMessage ? `Docker daemon unreachable (${dockerMessage})` : 'Docker daemon unreachable',
      );
    }
    if (conflictCount > 0) {
      parts.push(`${conflictCount} port conflict${conflictCount === 1 ? '' : 's'}`);
    }
    if (tlsExpired.length > 0) {
      parts.push(
        `${tlsExpired.length} expired TLS cert${tlsExpired.length === 1 ? '' : 's'}`,
      );
    } else if (tlsExpiring.length > 0) {
      const target = tlsExpiring[0];
      parts.push(
        tlsExpiring.length === 1
          ? `${target.name} TLS expires in ${target.tls_days_remaining}d`
          : `${tlsExpiring.length} TLS certs expiring soon`,
      );
    }
    if (downPinned.length > 0) {
      parts.push(
        downPinned.length === 1
          ? `Pinned ${downPinned[0].name} is down`
          : `${downPinned.length} pinned services down`,
      );
    }

    const isCritical = conflictCount > 0 || tlsExpired.length > 0 || downPinned.length > 0;
    const tlsTarget = tlsExpired[0] ?? tlsExpiring[0] ?? null;

    return {
      isCritical,
      summary: parts.join(' · '),
      dockerDown,
      conflictCount,
      tlsTarget,
      downPinnedTarget: downPinned[0] ?? null,
    };
  }, [allApps, apps, conflicts, dockerAvailable, dockerMessage]);

  const pinnedApps = useMemo(() => {
    return displayedApps
      .filter((a) => a.pinned)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }, [displayedApps]);

  const categorySections = useMemo(() => {
    const sortedCats = [...categories].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const catMap = new Map(sortedCats.map((c) => [c.id, c]));
    const buckets = new Map<string, AppItem[]>();
    const uncategorized: AppItem[] = [];

    for (const app of displayedApps) {
      if (app.category_id && catMap.has(app.category_id)) {
        const list = buckets.get(app.category_id);
        if (list) list.push(app);
        else buckets.set(app.category_id, [app]);
      } else {
        uncategorized.push(app);
      }
    }

    const sections: Array<{
      id: string;
      name: string;
      color: string;
      isFallback: boolean;
      items: AppItem[];
    }> = [];

    for (const cat of sortedCats) {
      const items = (buckets.get(cat.id) ?? []).sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
      );
      if (items.length > 0 || dragState !== null) {
        sections.push({
          id: cat.id,
          name: cat.name,
          color: cat.color || 'var(--accent)',
          isFallback: false,
          items,
        });
      }
    }

    if (uncategorized.length > 0) {
      uncategorized.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      sections.push({
        id: UNCATEGORIZED_SECTION_ID,
        name: 'Uncategorized',
        color: 'var(--cat-uncategorized)',
        isFallback: true,
        items: uncategorized,
      });
    }

    return sections;
  }, [categories, displayedApps, dragState]);

  const clearDragState = useCallback(() => {
    setDragState(null);
    setDropTargetCardId(null);
    setDropTargetSection(null);
  }, []);

  const handleCardDragStart = useCallback(
    (sectionId: string) => (e: React.DragEvent<HTMLElement>, app: AppItem) => {
      if (readOnly) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData('text/plain', app.id);
      if ('effectAllowed' in e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
      }
      setDragState({ appId: app.id, sourceSection: sectionId, pinned: app.pinned });
    },
    [readOnly],
  );

  const handleCardDragOver = useCallback(
    (sectionId: string) => (e: React.DragEvent<HTMLElement>, targetApp: AppItem) => {
      if (readOnly) return;

      // Reject non-pinned drops onto Pinned section cards
      if (
        sectionId === PINNED_SECTION_ID &&
        (!dragState || !dragState.pinned || dragState.sourceSection !== PINNED_SECTION_ID)
      ) {
        return;
      }

      e.preventDefault();
      if (dragState && dragState.appId === targetApp.id && dragState.sourceSection === sectionId) {
        return;
      }
      if (dropTargetCardId !== targetApp.id) {
        setDropTargetCardId(targetApp.id);
      }
      if (dragState && dragState.sourceSection !== sectionId && sectionId !== PINNED_SECTION_ID) {
        setDropTargetSection(sectionId);
      }
    },
    [dragState, dropTargetCardId, readOnly],
  );

  const handleCardDragLeave = useCallback((e: React.DragEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropTargetCardId(null);
  }, []);

  const handleCardDrop = useCallback(
    (sectionId: string, sectionItems: AppItem[]) =>
      (e: React.DragEvent<HTMLElement>, targetApp: AppItem) => {
        if (readOnly) return;
        e.preventDefault();
        e.stopPropagation();

        const draggedId = e.dataTransfer.getData('text/plain') || dragState?.appId || '';
        const sourceSection = dragState?.sourceSection;
        const isDraggedPinned =
          dragState?.pinned ?? Boolean(apps.find((a) => a.id === draggedId)?.pinned);
        clearDragState();

        if (!draggedId || draggedId === targetApp.id) return;

        if (sectionId === PINNED_SECTION_ID && (!isDraggedPinned || sourceSection !== PINNED_SECTION_ID)) {
          return;
        }

        // Reorder within the same section
        const sectionIds = sectionItems.map((a) => a.id);
        if (sectionIds.includes(draggedId)) {
          const reordered = reorderIdList(sectionIds, draggedId, targetApp.id);
          if (reordered) {
            onReorderApps(reordered);
          }
          return;
        }

        // Cross-category drop onto a card in another category
        if (
          sectionId !== PINNED_SECTION_ID &&
          sectionId !== UNCATEGORIZED_SECTION_ID &&
          sourceSection !== sectionId
        ) {
          onMoveCategory(draggedId, sectionId);
        }
      },
    [apps, clearDragState, dragState, onMoveCategory, onReorderApps, readOnly],
  );

  const handleSectionDragOver = useCallback(
    (sectionId: string, isFallback: boolean) => (e: React.DragEvent<HTMLElement>) => {
      if (readOnly || isFallback || sectionId === PINNED_SECTION_ID) return;
      if (dragState?.sourceSection === sectionId) return;
      e.preventDefault();
      if (dropTargetSection !== sectionId) {
        setDropTargetSection(sectionId);
      }
    },
    [dragState, dropTargetSection, readOnly],
  );

  const handleSectionDragLeave = useCallback(
    (sectionId: string) => (e: React.DragEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      if (dropTargetSection === sectionId) {
        setDropTargetSection(null);
      }
    },
    [dropTargetSection],
  );

  const handleSectionDrop = useCallback(
    (sectionId: string, isFallback: boolean) => (e: React.DragEvent<HTMLElement>) => {
      if (readOnly || isFallback || sectionId === PINNED_SECTION_ID) return;
      e.preventDefault();
      const draggedId = e.dataTransfer.getData('text/plain') || dragState?.appId || '';
      const draggedApp = apps.find((a) => a.id === draggedId);
      const sourceSection = dragState?.sourceSection ?? draggedApp?.category_id;
      clearDragState();

      if (!draggedId || sourceSection === sectionId) return;
      onMoveCategory(draggedId, sectionId);
    },
    [apps, clearDragState, dragState, onMoveCategory, readOnly],
  );

  const isAllActive = !activeSource && !activeStatus;

  return (
    <div className="home-view" data-density={activeDensity}>
      {attention && (
        <section
          className={`attention-banner${attention.isCritical ? ' is-danger' : ''}`}
          aria-label="Attention required"
        >
          <div className="attention-banner-main">
            <Icon
              name="warning"
              size={16}
              color={attention.isCritical ? 'var(--danger)' : 'var(--warning)'}
            />
            <span>{attention.summary}</span>
          </div>
          <div className="attention-banner-actions">
            {attention.conflictCount > 0 && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onSelectNav('conflicts')}
              >
                Fix conflicts
              </button>
            )}
            {attention.tlsTarget && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onOpenDetail(attention.tlsTarget!, 'network')}
              >
                Fix TLS
              </button>
            )}
            {attention.downPinnedTarget && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onOpenDetail(attention.downPinnedTarget!, 'overview')}
              >
                Inspect {attention.downPinnedTarget.name}
              </button>
            )}
            {attention.dockerDown && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onSelectNav('stacks')}
              >
                Check Stacks
              </button>
            )}
            {attention.dockerDown && onDismissDockerWarning && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={onDismissDockerWarning}
              >
                Dismiss
              </button>
            )}
          </div>
        </section>
      )}

      <div className="home-filter-bar">
        <div className="home-filter-pills" role="group" aria-label="Quick service filters">
          <button
            type="button"
            className={`filter-chip${isAllActive ? ' is-active' : ''}`}
            aria-pressed={isAllActive}
            onClick={() => handleSelectQuickPill('all')}
          >
            All
          </button>
          <button
            type="button"
            className={`filter-chip${activeStatus === 'up' ? ' is-active' : ''}`}
            aria-pressed={activeStatus === 'up'}
            onClick={() => handleSelectQuickPill('running')}
          >
            Running
          </button>
          <button
            type="button"
            className={`filter-chip${activeSource === 'docker' ? ' is-active' : ''}`}
            aria-pressed={activeSource === 'docker'}
            onClick={() => handleSelectQuickPill('docker')}
          >
            Docker
          </button>
          <button
            type="button"
            className={`filter-chip${activeSource === 'host' ? ' is-active' : ''}`}
            aria-pressed={activeSource === 'host'}
            onClick={() => handleSelectQuickPill('host')}
          >
            Host
          </button>
          <button
            type="button"
            className={`filter-chip${activeSource === 'custom' ? ' is-active' : ''}`}
            aria-pressed={activeSource === 'custom'}
            onClick={() => handleSelectQuickPill('custom')}
          >
            Custom
          </button>
          {zeroPortCount > 0 && (
            <button
              type="button"
              className={`filter-chip${showZeroPort ? ' is-active' : ''}`}
              aria-pressed={showZeroPort}
              onClick={() => setShowZeroPort((v) => !v)}
              title="Toggle containers and services without a published port"
            >
              No-port ({zeroPortCount})
            </button>
          )}
        </div>

        <div className="home-filter-pills">
          {effectiveHasFilters && (
            <button type="button" className="btn-ghost btn-sm" onClick={handleResetAllFilters}>
              Clear filters
            </button>
          )}
          <div className="segmented" role="group" aria-label="Card density">
            <button
              type="button"
              className={`segmented-btn${activeDensity === 'comfy' ? ' is-active' : ''}`}
              aria-pressed={activeDensity === 'comfy'}
              onClick={() => handleDensityChange('comfy')}
            >
              Comfy
            </button>
            <button
              type="button"
              className={`segmented-btn${activeDensity === 'compact' ? ' is-active' : ''}`}
              aria-pressed={activeDensity === 'compact'}
              onClick={() => handleDensityChange('compact')}
            >
              Compact
            </button>
          </div>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => onSelectNav('services')}
          >
            Services view
          </button>
        </div>
      </div>

      {initialLoading && apps.length === 0 ? (
        <div className="home-card-grid" aria-busy="true" aria-label="Loading services">
          <div className="skeleton skeleton-card" />
          <div className="skeleton skeleton-card" />
          <div className="skeleton skeleton-card" />
          <div className="skeleton skeleton-card" />
        </div>
      ) : displayedApps.length === 0 ? (
        effectiveHasFilters ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <Icon name="info" size={18} />
            </div>
            <div className="empty-state-title">No matching services</div>
            <div className="empty-state-desc">
              No services match the active search or filter criteria.
            </div>
            <div className="empty-state-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={handleResetAllFilters}
              >
                Reset filters
              </button>
            </div>
          </div>
        ) : (
          <div className="home-section">
            <EmptyState message="No listening ports or applications discovered yet." />
            {!readOnly && onAddApp && (
              <div className="empty-state-actions">
                <button type="button" className="btn-primary" onClick={onAddApp}>
                  + Add App
                </button>
              </div>
            )}
          </div>
        )
      ) : (
        <>
          {pinnedApps.length > 0 && (
            <section className="home-section" aria-label="Pinned Favorites">
              <div className="home-section-header">
                <button
                  type="button"
                  className="home-section-toggle"
                  aria-expanded={!collapsedSections[PINNED_SECTION_ID]}
                  onClick={() => toggleSection(PINNED_SECTION_ID)}
                >
                  <SectionChevron collapsed={Boolean(collapsedSections[PINNED_SECTION_ID])} />
                  <span>Pinned</span>
                  <span className="home-section-count">{pinnedApps.length}</span>
                </button>
              </div>

              {!collapsedSections[PINNED_SECTION_ID] && (
                <div className="home-pinned-grid">
                  {pinnedApps.map((app) => (
                    <AppCard
                      key={`pinned-${app.id}`}
                      app={app}
                      readOnly={readOnly}
                      safeMode={safeMode}
                      compact={activeDensity === 'compact'}
                      visibleFields={visibleFields}
                      draggable={!readOnly}
                      isDragging={
                        dragState?.sourceSection === PINNED_SECTION_ID &&
                        dragState?.appId === app.id
                      }
                      isDropTarget={
                        dragState?.sourceSection === PINNED_SECTION_ID &&
                        dragState?.pinned &&
                        dropTargetCardId === app.id
                      }
                      onDragStart={handleCardDragStart(PINNED_SECTION_ID)}
                      onDragOver={handleCardDragOver(PINNED_SECTION_ID)}
                      onDragLeave={handleCardDragLeave}
                      onDrop={handleCardDrop(PINNED_SECTION_ID, pinnedApps)}
                      onDragEnd={clearDragState}
                      onTogglePin={onTogglePin}
                      onStartStop={onStartStop}
                      onUnlockAndRun={onUnlockAndRun}
                      onOpenDetail={onOpenDetail}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {categorySections.map((section) => {
            const isCollapsed = Boolean(collapsedSections[section.id]);
            const isSectionDropTarget = dropTargetSection === section.id;

            return (
              <section
                key={section.id}
                className="home-section"
                aria-label={section.name}
                onDragOver={handleSectionDragOver(section.id, section.isFallback)}
                onDragLeave={handleSectionDragLeave(section.id)}
                onDrop={handleSectionDrop(section.id, section.isFallback)}
              >
                <div className="home-section-header">
                  <button
                    type="button"
                    className="home-section-toggle"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleSection(section.id)}
                  >
                    <SectionChevron collapsed={isCollapsed} />
                    <span
                      className="home-section-dot"
                      style={{ backgroundColor: section.color }}
                    />
                    <span>{section.name}</span>
                    <span className="home-section-count">{section.items.length}</span>
                  </button>
                </div>

                {!isCollapsed && (
                  <div
                    className={`home-card-grid${isSectionDropTarget ? ' is-drop-target' : ''}`}
                  >
                    {section.items.map((app) => (
                      <AppCard
                        key={app.id}
                        app={app}
                        readOnly={readOnly}
                        safeMode={safeMode}
                        compact={activeDensity === 'compact'}
                        visibleFields={visibleFields}
                        draggable={!readOnly}
                        isDragging={
                          dragState?.sourceSection === section.id &&
                          dragState?.appId === app.id
                        }
                        isDropTarget={
                          dragState?.sourceSection === section.id &&
                          dropTargetCardId === app.id
                        }
                        onDragStart={handleCardDragStart(section.id)}
                        onDragOver={handleCardDragOver(section.id)}
                        onDragLeave={handleCardDragLeave}
                        onDrop={handleCardDrop(section.id, section.items)}
                        onDragEnd={clearDragState}
                        onTogglePin={onTogglePin}
                        onStartStop={onStartStop}
                        onUnlockAndRun={onUnlockAndRun}
                        onOpenDetail={onOpenDetail}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
};

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { getCurrentPosition } from "@/lib/geo";
import { exampleListingTitle } from "@/lib/exampleListing";
import type { ActivityFeedItem } from "@/lib/social";

type FeedRead = {
  viewerId: string | null;
  items: ActivityFeedItem[];
  friendIds: string[];
  unavailable: boolean;
  followsUnavailable: boolean;
};

const emptyFeed: ActivityFeedItem[] = [];
const emptyFriends: string[] = [];

const distanceMeters = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const dy = (lat1 - lat2) * 111000;
  const dx = (lng1 - lng2) * 85000;
  return Math.round(Math.sqrt(dx * dx + dy * dy));
};

export const useActivityFeed = () => {
  const { user } = useAuth();
  const viewerId = user?.id ?? null;
  const [read, setRead] = useState<FeedRead | null>(null);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setRead(null);

    try {
      const [reviewsResult, photosResult, businessesResult, followsResult] = await Promise.all([
        supabase
          .from("reviews")
          .select("id, user_id, business_id, rating, body, created_at, businesses(id, name, city, image_url, latitude, longitude)")
          .order("created_at", { ascending: false })
          .limit(30).abortSignal(signal),
        supabase
          .from("business_photos")
          .select("id, user_id, business_id, url, caption, created_at, businesses(id, name, city, image_url, latitude, longitude)")
          .order("created_at", { ascending: false })
          .limit(30).abortSignal(signal),
        supabase
          .from("businesses")
          .select("id, owner_user_id, name, city, image_url, latitude, longitude, created_at")
          .order("created_at", { ascending: false })
          .limit(12).abortSignal(signal),
        viewerId
          ? supabase.from("follows").select("follower_id,following_id").eq("follower_id", viewerId).abortSignal(signal)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (signal.aborted) return;
      if ([reviewsResult, photosResult, businessesResult].some(({ data, error }) => error || !Array.isArray(data))) {
        throw new Error("Activité indisponible");
      }
      const followsUnavailable = !!followsResult.error || !Array.isArray(followsResult.data) ||
        followsResult.data.some(row => row?.follower_id !== viewerId || typeof row.following_id !== "string" || !row.following_id);
      const friendIds = followsUnavailable ? [] : (followsResult.data ?? []).map(row => row.following_id);

      const userIds = new Set<string>();
      for (const row of (reviewsResult.data || [])) userIds.add(row.user_id);
      for (const row of (photosResult.data || [])) userIds.add(row.user_id);
      for (const row of (businessesResult.data || [])) if (row.owner_user_id) userIds.add(row.owner_user_id);

      const { data: profiles } = userIds.size
        ? await supabase.from("profiles").select("id, display_name").in("id", Array.from(userIds)).abortSignal(signal)
        : { data: [] };
      if (signal.aborted) return;

      const profileMap = new Map<string, string>();
      for (const profile of (profiles || [])) profileMap.set(profile.id, profile.display_name || "Utilisateur");

      const reviewItems: ActivityFeedItem[] = ((reviewsResult.data || [])).map((review) => ({
        id: `review-${review.id}`,
        type: "review",
        actor_id: review.user_id,
        actor_name: profileMap.get(review.user_id) || "Utilisateur",
        created_at: review.created_at,
        business_id: review.businesses?.id || review.business_id,
        business_name: review.businesses?.name || "Commerce local",
        business_city: review.businesses?.city || null,
        business_image_url: review.businesses?.image_url || null,
        business_latitude: review.businesses?.latitude,
        business_longitude: review.businesses?.longitude,
        rating: review.rating,
        body: review.body,
      }));

      const photoItems: ActivityFeedItem[] = ((photosResult.data || [])).map((photo) => ({
        id: `photo-${photo.id}`,
        type: "photo",
        actor_id: photo.user_id,
        actor_name: profileMap.get(photo.user_id) || "Utilisateur",
        created_at: photo.created_at,
        business_id: photo.businesses?.id || photo.business_id,
        business_name: photo.businesses?.name || "Commerce local",
        business_city: photo.businesses?.city || null,
        business_image_url: photo.businesses?.image_url || photo.url || null,
        business_latitude: photo.businesses?.latitude,
        business_longitude: photo.businesses?.longitude,
        media_url: photo.url,
        body: photo.caption,
      }));

      const businessItems: ActivityFeedItem[] = ((businessesResult.data || [])).map((business) => ({
        id: `business-${business.id}`,
        type: "business",
        actor_id: business.owner_user_id || business.id,
        actor_name: profileMap.get(business.owner_user_id) || "QMaps",
        created_at: business.created_at,
        business_id: business.id,
        business_name: business.name,
        business_city: business.city,
        business_image_url: business.image_url,
        business_latitude: business.latitude,
        business_longitude: business.longitude,
        body: "Nouveau commerce à découvrir",
      }));

      const items = [...reviewItems, ...photoItems, ...businessItems]
        .filter((item) => !exampleListingTitle({ id: item.business_id, name: item.business_name }))
        .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
        .slice(0, 40);
      setRead({ viewerId, items, friendIds, unavailable: false, followsUnavailable });
    } catch {
      if (!signal.aborted) setRead({ viewerId, items: [], friendIds: [], unavailable: true, followsUnavailable: false });
    }
  }, [viewerId]);

  useEffect(() => {
    const handleRefresh = () => { void refresh(); };
    handleRefresh();
    window.addEventListener("qmaps:follows-updated", handleRefresh);
    return () => {
      request.current?.abort();
      window.removeEventListener("qmaps:follows-updated", handleRefresh);
    };
  }, [refresh]);

  const current = read?.viewerId === viewerId ? read : null;
  const all = current?.items ?? emptyFeed;
  const friendIds = current?.friendIds ?? emptyFriends;
  const friends = useMemo(() => all.filter((item) => friendIds.includes(item.actor_id)), [all, friendIds]);
  const [nearby, setNearby] = useState<{ source: FeedRead; items: ActivityFeedItem[] } | null>(null);

  useEffect(() => {
    if (!current || !all.length) return;
    let cancelled = false;
    const loadNearby = async () => {
      try {
        const coords = await getCurrentPosition();
        if (cancelled) return;
        const items = all
          .map((item) => ({
            ...item,
            distance_meters: item.business_latitude != null && item.business_longitude != null
              ? distanceMeters(item.business_latitude, item.business_longitude, coords.latitude, coords.longitude)
              : null,
          }))
          .filter((item) => item.distance_meters != null && (item.distance_meters || 0) <= 5000)
          .sort((a, b) => (a.distance_meters || 0) - (b.distance_meters || 0))
          .slice(0, 20);
        setNearby({ source: current, items });
      } catch {
        if (!cancelled) setNearby({ source: current, items: [] });
      }
    };

    void loadNearby();
    return () => { cancelled = true; };
  }, [all, current]);

  return {
    all, friends, friendIds, refresh,
    nearby: nearby?.source === current ? nearby.items : emptyFeed,
    loading: current === null,
    unavailable: current?.unavailable ?? false,
    followsUnavailable: current?.followsUnavailable ?? false,
  };
};

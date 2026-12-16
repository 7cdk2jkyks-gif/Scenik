export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      revenuecat_reconciliation_clock: {
        Row: { singleton: boolean; revision: number };
        Insert: { singleton?: boolean; revision?: number };
        Update: { singleton?: boolean; revision?: number };
        Relationships: [];
      };

      introductory_journeys: {
        Row: {
          user_id: string;
          request_id: string | null;
          request_hash: string | null;
          mode: "planner" | "surprise" | null;
          reservation_token: string | null;
          reserved_until: string | null;
          consumed_at: string | null;
          journey_id: string | null;
          journey: Json | null;
          transition_seen_at: string | null;
        };
        Insert: {
          user_id: string;
          request_id?: string | null;
          request_hash?: string | null;
          mode?: "planner" | "surprise" | null;
          reservation_token?: string | null;
          reserved_until?: string | null;
          consumed_at?: string | null;
          journey_id?: string | null;
          journey?: Json | null;
          transition_seen_at?: string | null;
        };
        Update: {
          user_id?: string;
          request_id?: string | null;
          request_hash?: string | null;
          mode?: "planner" | "surprise" | null;
          reservation_token?: string | null;
          reserved_until?: string | null;
          consumed_at?: string | null;
          journey_id?: string | null;
          journey?: Json | null;
          transition_seen_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "introductory_journeys_journey_id_fkey";
            columns: ["journey_id"];
            isOneToOne: false;
            referencedRelation: "journey_history";
            referencedColumns: ["id"];
          },
        ];
      };

      surprise_generation_requests: {
        Row: { id: string; user_id: string; created_at: string };
        Insert: { id: string; user_id: string; created_at?: string };
        Update: { id?: string; user_id?: string; created_at?: string };
        Relationships: [];
      };
      journey_history: {
        Row: {
          id: string;
          user_id: string;
          preferences?: Json;
          mode: "planner" | "surprise" | "community";
          generated_at: string;
          started_at: string | null;
          completed_at: string | null;
          completed_scenic_score: number | null;
          measured_navigation_seconds: number | null;
          saved_at: string | null;
          mood: string;
          theme: string;
          requested_extra_minutes: number | null;
          requested_drive_minutes: number | null;
          planned_distance_m: number;
          planned_duration_s: number;
          measured_extra_seconds: number;
          destination_place_id: string | null;
          destination_region_code: string | null;
          discovery_count_presented: number;
          discovery_count_encountered: number | null;
          community_source_route_id: string | null;
        };
        Insert: {
          id: string;
          user_id: string;
          preferences?: Json;
          mode: "planner" | "surprise" | "community";
          generated_at?: string;
          started_at?: string | null;
          completed_at?: string | null;
          completed_scenic_score?: number | null;
          measured_navigation_seconds?: number | null;
          saved_at?: string | null;
          mood: string;
          theme: string;
          requested_extra_minutes?: number | null;
          requested_drive_minutes?: number | null;
          planned_distance_m: number;
          planned_duration_s: number;
          measured_extra_seconds: number;
          destination_place_id?: string | null;
          destination_region_code?: string | null;
          discovery_count_presented: number;
          discovery_count_encountered?: number | null;
          community_source_route_id?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["journey_history"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "journey_history_community_source_route_id_fkey";
            columns: ["community_source_route_id"];
            isOneToOne: false;
            referencedRelation: "routes";
            referencedColumns: ["id"];
          },
        ];
      };
      journey_preferences: {
        Row: {
          user_id: string;
          onboarding_version: number;
          onboarding_completed_at: string | null;
          driving_priorities: Json;
          preferred_themes: Json;
          preferred_moods: Json;
          preferred_discover: string | null;
          food_subtype: string | null;
          preferred_extra_time: number;
          journey_occasions: Json;
          travel_companions: Json;
          detour_priorities: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          onboarding_version: number;
          onboarding_completed_at?: string | null;
          driving_priorities?: Json;
          preferred_themes?: Json;
          preferred_moods?: Json;
          preferred_discover?: string | null;
          food_subtype?: string | null;
          preferred_extra_time: number;
          journey_occasions?: Json;
          travel_companions?: Json;
          detour_priorities?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["journey_preferences"]["Insert"]>;
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          bio: string;
          created_at: string;
          display_name: string;
          id: string;
          scenik_voice: string;
          terms_accepted_at: string | null;
          units: string;
          updated_at: string;
        };
        Insert: {
          avatar_url?: string | null;
          bio?: string;
          created_at?: string;
          display_name?: string;
          id: string;
          scenik_voice?: string;
          terms_accepted_at?: string | null;
          units?: string;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          bio?: string;
          created_at?: string;
          display_name?: string;
          id?: string;
          scenik_voice?: string;
          terms_accepted_at?: string | null;
          units?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      journey_memories_preferences: {
        Row: { user_id: string; version: number; enabled: boolean; updated_at: string };
        Insert: { user_id: string; version: number; enabled: boolean; updated_at?: string };
        Update: Partial<Database["public"]["Tables"]["journey_memories_preferences"]["Insert"]>;
        Relationships: [];
      };
      product_education_state: {
        Row: {
          user_id: string;
          tour_version: number;
          tour_outcome: "completed" | "skipped" | null;
          tour_outcome_at: string | null;
          completed_hints: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          tour_version?: number;
          tour_outcome?: "completed" | "skipped" | null;
          tour_outcome_at?: string | null;
          completed_hints?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["product_education_state"]["Insert"]>;
        Relationships: [];
      };
      road_reports: {
        Row: {
          created_at: string;
          expires_at: string;
          id: string;
          kind: Database["public"]["Enums"]["road_report_type"];
          lat: number;
          lng: number;
          note: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          expires_at?: string;
          id?: string;
          kind: Database["public"]["Enums"]["road_report_type"];
          lat: number;
          lng: number;
          note?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["road_report_type"];
          lat?: number;
          lng?: number;
          note?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      route_comments: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          route_id: string;
          user_id: string;
        };
        Insert: {
          body: string;
          created_at?: string;
          id?: string;
          route_id: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          route_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "route_comments_route_id_fkey";
            columns: ["route_id"];
            isOneToOne: false;
            referencedRelation: "routes";
            referencedColumns: ["id"];
          },
        ];
      };
      route_generations: {
        Row: {
          created_at: string;
          id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      abuse_operation_buckets: {
        Row: {
          signal_hash: string;
          operation: string;
          window_started_at: string;
          request_count: number;
        };
        Insert: {
          signal_hash: string;
          operation: string;
          window_started_at: string;
          request_count: number;
        };
        Update: {
          signal_hash?: string;
          operation?: string;
          window_started_at?: string;
          request_count?: number;
        };
        Relationships: [];
      };
      expensive_operation_buckets: {
        Row: {
          operation: string;
          request_count: number;
          user_id: string;
          window_started_at: string;
        };
        Insert: {
          operation: string;
          request_count: number;
          user_id: string;
          window_started_at: string;
        };
        Update: {
          operation?: string;
          request_count?: number;
          user_id?: string;
          window_started_at?: string;
        };
        Relationships: [];
      };
      route_likes: {
        Row: {
          created_at: string;
          route_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          route_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          route_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "route_likes_route_id_fkey";
            columns: ["route_id"];
            isOneToOne: false;
            referencedRelation: "routes";
            referencedColumns: ["id"];
          },
        ];
      };
      route_ratings: {
        Row: {
          created_at: string;
          rating: number;
          route_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          rating: number;
          route_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          rating?: number;
          route_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "route_ratings_route_id_fkey";
            columns: ["route_id"];
            isOneToOne: false;
            referencedRelation: "routes";
            referencedColumns: ["id"];
          },
        ];
      };
      routes: {
        Row: {
          comment_count: number;
          copy_source_route_id: string | null;
          created_at: string;
          end_address: string;
          end_lat: number;
          end_lng: number;
          extra_minutes: number;
          highlights: Json;
          id: string;
          is_public: boolean;
          like_count: number;
          mood: string;
          narrative: string;
          rating_avg: number;
          rating_count: number;
          scenic_score: number;
          start_address: string;
          start_lat: number;
          start_lng: number;
          theme: string;
          title: string;
          updated_at: string;
          user_id: string;
          waypoints: Json;
        };
        Insert: {
          comment_count?: number;
          copy_source_route_id?: string | null;
          created_at?: string;
          end_address: string;
          end_lat: number;
          end_lng: number;
          extra_minutes?: number;
          highlights?: Json;
          id?: string;
          is_public?: boolean;
          like_count?: number;
          mood: string;
          narrative?: string;
          rating_avg?: number;
          rating_count?: number;
          scenic_score?: number;
          start_address: string;
          start_lat: number;
          start_lng: number;
          theme: string;
          title: string;
          updated_at?: string;
          user_id: string;
          waypoints?: Json;
        };
        Update: {
          comment_count?: number;
          copy_source_route_id?: string | null;
          created_at?: string;
          end_address?: string;
          end_lat?: number;
          end_lng?: number;
          extra_minutes?: number;
          highlights?: Json;
          id?: string;
          is_public?: boolean;
          like_count?: number;
          mood?: string;
          narrative?: string;
          rating_avg?: number;
          rating_count?: number;
          scenic_score?: number;
          start_address?: string;
          start_lat?: number;
          start_lng?: number;
          theme?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
          waypoints?: Json;
        };
        Relationships: [];
      };
      saved_searches: {
        Row: {
          created_at: string;
          end_address: string;
          extra_minutes: number;
          id: string;
          discover?: string | null;
          food_subtype?: string | null;
          mood: string;
          start_address: string;
          theme: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          end_address: string;
          extra_minutes?: number;
          id?: string;
          discover?: string | null;
          food_subtype?: string | null;
          mood?: string;
          start_address: string;
          theme?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          end_address?: string;
          extra_minutes?: number;
          id?: string;
          discover?: string | null;
          food_subtype?: string | null;
          mood?: string;
          start_address?: string;
          theme?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean | null;
          created_at: string | null;
          current_period_end: string | null;
          current_period_start: string | null;
          entitlement_id: string | null;
          environment: string;
          id: string;
          paddle_customer_id: string | null;
          paddle_subscription_id: string | null;
          period_type: string;
          price_id: string;
          product_id: string;
          provider: string;
          revenuecat_app_user_id: string | null;
          revenuecat_event_at: string | null;
          revenuecat_event_id: string | null;
          status: string;
          store_transaction_id: string | null;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          cancel_at_period_end?: boolean | null;
          created_at?: string | null;
          current_period_end?: string | null;
          current_period_start?: string | null;
          entitlement_id?: string | null;
          environment?: string;
          id?: string;
          paddle_customer_id?: string | null;
          paddle_subscription_id?: string | null;
          period_type?: string;
          price_id: string;
          product_id: string;
          provider?: string;
          revenuecat_app_user_id?: string | null;
          revenuecat_event_at?: string | null;
          revenuecat_event_id?: string | null;
          status?: string;
          store_transaction_id?: string | null;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          cancel_at_period_end?: boolean | null;
          created_at?: string | null;
          current_period_end?: string | null;
          current_period_start?: string | null;
          entitlement_id?: string | null;
          environment?: string;
          id?: string;
          paddle_customer_id?: string | null;
          paddle_subscription_id?: string | null;
          period_type?: string;
          price_id?: string;
          product_id?: string;
          provider?: string;
          revenuecat_app_user_id?: string | null;
          revenuecat_event_at?: string | null;
          revenuecat_event_id?: string | null;
          status?: string;
          store_transaction_id?: string | null;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      user_badges: {
        Row: {
          awarded_at: string;
          badge_key: string;
          id: string;
          user_id: string;
        };
        Insert: {
          awarded_at?: string;
          badge_key: string;
          id?: string;
          user_id: string;
        };
        Update: {
          awarded_at?: string;
          badge_key?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      receive_revenuecat_transfer: {
        Args: { p_id: string; p_at: string; p_from: string[]; p_to: string[] };
        Returns: boolean;
      };
      apply_revenuecat_transfer: {
        Args: { p_id: string; p_revision: number; p_evidence: Json };
        Returns: boolean;
      };
      apply_revenuecat_verified_event: {
        Args: { p_revision: number; p_event: Json };
        Returns: boolean;
      };

      owner_testing_authorized: { Args: { p_user_id: string }; Returns: boolean };
      apply_owner_testing_event: {
        Args: {
          p_event_id: string;
          p_event_at: string;
          p_user_id: string;
          p_transaction_id: string;
          p_kind: string;
          p_purchased_at: string;
          p_expires_at: string;
        };
        Returns: boolean;
      };
      introductory_mailbox: { Args: { p_user_id: string }; Returns: string | null };
      introductory_journey_eligible: { Args: { p_user_id: string }; Returns: boolean };
      introductory_journey_status: {
        Args: { p_user_id: string; p_mark_seen?: boolean };
        Returns: Json;
      };
      reserve_introductory_journey: {
        Args: {
          p_user_id: string;
          p_request_id: string;
          p_hash: string;
          p_mode: string;
          p_token: string;
        };
        Returns: Json;
      };
      release_introductory_journey: {
        Args: { p_user_id: string; p_token: string };
        Returns: undefined;
      };
      complete_introductory_journey: {
        Args: { p_user_id: string; p_token: string; p_history: Json; p_journey: Json };
        Returns: undefined;
      };
      read_introductory_journey: {
        Args: { p_user_id: string; p_journey_id: string };
        Returns: Json;
      };

      record_generated_journey: {
        Args: {
          p_preferences?: Json;
          p_community_source_route_id: string | null;
          p_destination_place_id: string | null;
          p_destination_region_code: string | null;
          p_discovery_count_encountered: number | null;
          p_discovery_count_presented: number;
          p_id: string;
          p_user_id: string;
          p_measured_extra_seconds: number;
          p_mode: string;
          p_mood: string;
          p_planned_distance_m: number;
          p_planned_duration_s: number;
          p_requested_drive_minutes: number | null;
          p_requested_extra_minutes: number | null;
          p_theme: string;
        };
        Returns: Database["public"]["Tables"]["journey_history"]["Row"];
      };
      complete_journey_memory: {
        Args: {
          p_id: string;
          p_user_id: string;
          p_discovery_count_encountered?: number | null;
          p_completed_scenic_score?: number | null;
          p_measured_navigation_seconds?: number | null;
        };
        Returns: Database["public"]["Tables"]["journey_history"]["Row"];
      };
      transition_journey_history: {
        Args: {
          p_discovery_count_encountered?: number | null;
          p_discovery_count_presented?: number | null;
          p_id: string;
          p_measured_extra_seconds?: number | null;
          p_planned_distance_m?: number | null;
          p_planned_duration_s?: number | null;
          p_transition: string;
          p_user_id: string;
        };
        Returns: Database["public"]["Tables"]["journey_history"]["Row"];
      };
      apply_revenuecat_subscription_event:
        | {
            Args: {
              p_cancel_at_period_end: boolean;
              p_current_period_end: string | null;
              p_current_period_start: string | null;
              p_entitlement_id: string;
              p_event_at: string;
              p_event_id: string;
              p_product_id: string;
              p_status: string;
              p_store_transaction_id: string;
              p_user_id: string;
            };
            Returns: boolean;
          }
        | {
            Args: {
              p_event_id: string;
              p_event_at: string;
              p_user_id: string;
              p_product_id: string;
              p_entitlement_id: string;
              p_store_transaction_id: string;
              p_status: string;
              p_current_period_start: string | null;
              p_current_period_end: string | null;
              p_cancel_at_period_end: boolean;
              p_period_type: string;
            };
            Returns: boolean;
          };
      consume_abuse_operation: {
        Args: {
          p_signal_hash: string;
          p_operation: string;
          p_limit: number;
          p_window_seconds: number;
        };
        Returns: boolean;
      };
      consume_expensive_operation: {
        Args: {
          p_limit: number;
          p_operation: string;
          p_user_id: string;
          p_window_seconds: number;
        };
        Returns: boolean;
      };

      award_badge: {
        Args: { key: string; user_uuid: string };
        Returns: undefined;
      };
      count_generations_this_month: {
        Args: { user_uuid: string };
        Returns: number;
      };
      get_public_profile: {
        Args: { _user_id: string };
        Returns: {
          avatar_url: string;
          bio: string;
          created_at: string;
          display_name: string;
          id: string;
        }[];
      };
      get_public_profiles: {
        Args: { _user_ids: string[] };
        Returns: {
          avatar_url: string;
          bio: string;
          created_at: string;
          display_name: string;
          id: string;
        }[];
      };
      has_active_subscription: {
        Args: { check_env?: string; user_uuid: string };
        Returns: boolean;
      };
      reserve_route_generation: {
        Args: { p_exempt?: boolean; p_limit: number; p_user_id: string };
        Returns: boolean;
      };
    };
    Enums: {
      road_report_type: "camera" | "closure" | "works" | "hazard";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      road_report_type: ["camera", "closure", "works", "hazard"],
    },
  },
} as const;

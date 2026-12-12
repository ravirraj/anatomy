
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            analysis_compatibility_metadata_fragments: {
              ComputedFields: never
              Row: {
                organization_id: string
                analysis_id: string
                publication_id: string
                field_name: string
                fragment_no: number
                payload: string
              }
              Insert: {
                organization_id: string
                analysis_id: string
                publication_id: string
                field_name: string
                fragment_no: number
                payload: string
              }
              Update: {
                organization_id?: string
                analysis_id?: string
                publication_id?: string
                field_name?: string
                fragment_no?: number
                payload?: string
              }
              Relationships: [{
                foreignKeyName: "analysis_compatibility_metad_organization_id_analysis_id__fkey1"
                columns: ["organization_id", "analysis_id", "publication_id"]
                isOneToOne: false
                referencedRelation: "analysis_compatibility_metadata"
                referencedColumns: ["organization_id", "analysis_id", "publication_id"]
              }]
            }
            "ai_cache": {
                  Row: {
                    "body": string,"created_at": string,"expires_at": string,"id": string,"key": string,"model": string,"organization_id": string,"task": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"expires_at"?: string,"id"?: string,"key": string,"model": string,"organization_id": string,"task": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"expires_at"?: string,"id"?: string,"key"?: string,"model"?: string,"organization_id"?: string,"task"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_cache_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"analyses": {
                  Row: {
                    "active_publication_id": string | null,"candidate_publication_id": string | null,"managed_run_id": string | null,"managed_run_claimed_at": string | null,"managed_run_executing": boolean,"commit_sha": string | null,"coverage": Json | null,"created_at": string,"detected_projects": Json | null,"error": string | null,"finished_at": string | null,"id": string,"organization_id": string,"project_id": string,"schema_version": number | null,"stage": Database["public"]['Enums']["analysis_stage"] | null,"stage_message": string | null,"started_at": string | null,"status": Database["public"]['Enums']["analysis_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "active_publication_id"?: string | null,"candidate_publication_id"?: string | null,"managed_run_id"?: string | null,"managed_run_claimed_at"?: string | null,"managed_run_executing"?: boolean,"commit_sha"?: string | null,"coverage"?: Json | null,"created_at"?: string,"detected_projects"?: Json | null,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"organization_id": string,"project_id": string,"schema_version"?: number | null,"stage"?: Database["public"]['Enums']["analysis_stage"] | null,"stage_message"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["analysis_status"]
                  }
                  Update: {
                    "active_publication_id"?: string | null,"candidate_publication_id"?: string | null,"managed_run_id"?: string | null,"managed_run_claimed_at"?: string | null,"managed_run_executing"?: boolean,"commit_sha"?: string | null,"coverage"?: Json | null,"created_at"?: string,"detected_projects"?: Json | null,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"organization_id"?: string,"project_id"?: string,"schema_version"?: number | null,"stage"?: Database["public"]['Enums']["analysis_stage"] | null,"stage_message"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["analysis_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "analyses_active_publication_fk"
      columns: ["organization_id","id","active_publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    },{
      foreignKeyName: "analyses_candidate_publication_fk"
      columns: ["organization_id","id","candidate_publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    },{
      foreignKeyName: "analyses_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analyses_project_id_organization_id_fkey"
      columns: ["project_id","organization_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","organization_id"]
    }
                  ]
                },"config_references": {
                  Row: {
                    "analysis_id": string,"detail": string | null,"detail_present": boolean | null,"file_path": string,"file_reference_path": string | null,"id": string,"input_ordinal": number | null,"kind": string,"line": number,"negative_zero_fields": (string)[],"organization_id": string,"publication_id": string | null,"publication_key": string,"variable": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"detail"?: string | null,"detail_present"?: boolean | null,"file_path": string,"file_reference_path"?: string | null,"id"?: string,"input_ordinal"?: number | null,"kind": string,"line": number,"negative_zero_fields"?: (string)[],"organization_id": string,"publication_id"?: string | null,"publication_key"?: string,"variable": string
                  }
                  Update: {
                    "analysis_id"?: string,"detail"?: string | null,"detail_present"?: boolean | null,"file_path"?: string,"file_reference_path"?: string | null,"id"?: string,"input_ordinal"?: number | null,"kind"?: string,"line"?: number,"negative_zero_fields"?: (string)[],"organization_id"?: string,"publication_id"?: string | null,"publication_key"?: string,"variable"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "config_references_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "config_references_organization_id_analysis_id_publication__fkey"
      columns: ["organization_id","analysis_id","publication_key","file_reference_path"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["organization_id","analysis_id","publication_key","path"]
    },{
      foreignKeyName: "config_references_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "config_references_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"content_quarantine": {
                  Row: {
                    "classifier_version": string,"content_hash": string,"fingerprint": string,"first_seen_at": string,"hmac_key_version": number,"last_seen_at": string,"organization_id": string,"reason_codes": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "classifier_version": string,"content_hash": string,"fingerprint": string,"first_seen_at"?: string,"hmac_key_version": number,"last_seen_at"?: string,"organization_id": string,"reason_codes": (string)[]
                  }
                  Update: {
                    "classifier_version"?: string,"content_hash"?: string,"fingerprint"?: string,"first_seen_at"?: string,"hmac_key_version"?: number,"last_seen_at"?: string,"organization_id"?: string,"reason_codes"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "content_quarantine_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"dependencies": {
                  Row: {
                    "analysis_id": string,"dir": string,"id": string,"imported_by": number,"input_ordinal": number | null,"kind": string,"manifest_path": string,"name": string,"negative_zero_fields": (string)[],"organization_id": string,"publication_id": string | null,"publication_key": string,"version": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"dir": string,"id"?: string,"imported_by"?: number,"input_ordinal"?: number | null,"kind": string,"manifest_path": string,"name": string,"negative_zero_fields"?: (string)[],"organization_id": string,"publication_id"?: string | null,"publication_key"?: string,"version"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"dir"?: string,"id"?: string,"imported_by"?: number,"input_ordinal"?: number | null,"kind"?: string,"manifest_path"?: string,"name"?: string,"negative_zero_fields"?: (string)[],"organization_id"?: string,"publication_id"?: string | null,"publication_key"?: string,"version"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "dependencies_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "dependencies_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "dependencies_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    },{
      foreignKeyName: "dependencies_scoped_manifest_fk"
      columns: ["analysis_id","organization_id","publication_key","manifest_path"]
isOneToOne: false
      referencedRelation: "manifests"
      referencedColumns: ["analysis_id","organization_id","publication_key","path"]
    }
                  ]
                },"edges": {
                  Row: {
                    "analysis_id": string,"id": string,"input_ordinal": number | null,"kind": string,"line": number,"negative_zero_fields": (string)[],"organization_id": string,"publication_id": string | null,"publication_key": string,"source_file_id": string,"specifier": string,"target_file_id": string,"type_only": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"id"?: string,"input_ordinal"?: number | null,"kind": string,"line": number,"negative_zero_fields"?: (string)[],"organization_id": string,"publication_id"?: string | null,"publication_key"?: string,"source_file_id": string,"specifier": string,"target_file_id": string,"type_only": boolean
                  }
                  Update: {
                    "analysis_id"?: string,"id"?: string,"input_ordinal"?: number | null,"kind"?: string,"line"?: number,"negative_zero_fields"?: (string)[],"organization_id"?: string,"publication_id"?: string | null,"publication_key"?: string,"source_file_id"?: string,"specifier"?: string,"target_file_id"?: string,"type_only"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "edges_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "edges_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "edges_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    },{
      foreignKeyName: "edges_source_file_id_organization_id_fkey"
      columns: ["source_file_id","organization_id"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "edges_source_file_id_publication_fk"
      columns: ["source_file_id","organization_id","analysis_id","publication_key"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id","analysis_id","publication_key"]
    },{
      foreignKeyName: "edges_target_file_id_organization_id_fkey"
      columns: ["target_file_id","organization_id"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "edges_target_file_id_publication_fk"
      columns: ["target_file_id","organization_id","analysis_id","publication_key"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id","analysis_id","publication_key"]
    }
                  ]
                },"entry_points": {
                  Row: {
                    "analysis_id": string,"detail": string | null,"id": string,"input_ordinal": number | null,"kind": string,"managed_manifest_path": string | null,"manifest_path": string | null,"negative_zero_fields": (string)[],"organization_id": string,"path": string,"present_fields": (string)[],"publication_id": string | null,"publication_key": string,"resolved": boolean,"resolved_file_path": string | null,"source": string,"unresolved_reason": string | null,"via": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"detail"?: string | null,"id"?: string,"input_ordinal"?: number | null,"kind": string,"managed_manifest_path"?: string | null,"manifest_path"?: string | null,"negative_zero_fields"?: (string)[],"organization_id": string,"path": string,"present_fields"?: (string)[],"publication_id"?: string | null,"publication_key"?: string,"resolved": boolean,"resolved_file_path"?: string | null,"source": string,"unresolved_reason"?: string | null,"via"?: NonNullable<Json>
                  }
                  Update: {
                    "analysis_id"?: string,"detail"?: string | null,"id"?: string,"input_ordinal"?: number | null,"kind"?: string,"managed_manifest_path"?: string | null,"manifest_path"?: string | null,"negative_zero_fields"?: (string)[],"organization_id"?: string,"path"?: string,"present_fields"?: (string)[],"publication_id"?: string | null,"publication_key"?: string,"resolved"?: boolean,"resolved_file_path"?: string | null,"source"?: string,"unresolved_reason"?: string | null,"via"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "entry_points_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "entry_points_analysis_id_organization_id_publication_key_m_fkey"
      columns: ["analysis_id","organization_id","publication_key","managed_manifest_path"]
isOneToOne: false
      referencedRelation: "manifests"
      referencedColumns: ["analysis_id","organization_id","publication_key","path"]
    },{
      foreignKeyName: "entry_points_organization_id_analysis_id_publication_key_r_fkey"
      columns: ["organization_id","analysis_id","publication_key","resolved_file_path"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["organization_id","analysis_id","publication_key","path"]
    },{
      foreignKeyName: "entry_points_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entry_points_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"file_contents": {
                  Row: {
                    "content_hash": string,"created_at": string,"last_referenced_at": string,"organization_id": string,"payload": string,"size": number
                  }
                  ComputedFields: never
                  Insert: {
                    "content_hash": string,"created_at"?: string,"last_referenced_at"?: string,"organization_id": string,"payload": string,"size": number
                  }
                  Update: {
                    "content_hash"?: string,"created_at"?: string,"last_referenced_at"?: string,"organization_id"?: string,"payload"?: string,"size"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "file_contents_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"file_roles": {
                  Row: {
                    "file_id": string,"id": string,"organization_id": string,"role": string,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "file_id": string,"id"?: string,"organization_id": string,"role": string,"source": string
                  }
                  Update: {
                    "file_id"?: string,"id"?: string,"organization_id"?: string,"role"?: string,"source"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "file_roles_file_id_organization_id_fkey"
      columns: ["file_id","organization_id"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "file_roles_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"files": {
                  Row: {
                    "analysis_id": string,"bytes": number | null,"content_status": string,"exports": (string)[] | null,"fan_in": number | null,"fan_out": number | null,"hash": string | null,"id": string,"input_ordinal": number | null,"lines": number | null,"module": string | null,"negative_zero_fields": (string)[],"organization_id": string,"path": string,"publication_id": string | null,"publication_key": string,"reached_by": string | null,"skip_detail": string | null,"skip_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"bytes"?: number | null,"content_status"?: string,"exports"?: (string)[] | null,"fan_in"?: number | null,"fan_out"?: number | null,"hash"?: string | null,"id"?: string,"input_ordinal"?: number | null,"lines"?: number | null,"module"?: string | null,"negative_zero_fields"?: (string)[],"organization_id": string,"path": string,"publication_id"?: string | null,"publication_key"?: string,"reached_by"?: string | null,"skip_detail"?: string | null,"skip_reason"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"bytes"?: number | null,"content_status"?: string,"exports"?: (string)[] | null,"fan_in"?: number | null,"fan_out"?: number | null,"hash"?: string | null,"id"?: string,"input_ordinal"?: number | null,"lines"?: number | null,"module"?: string | null,"negative_zero_fields"?: (string)[],"organization_id"?: string,"path"?: string,"publication_id"?: string | null,"publication_key"?: string,"reached_by"?: string | null,"skip_detail"?: string | null,"skip_reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "files_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "files_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "files_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"insights": {
                  Row: {
                    "analysis_id": string,"body": string,"created_at": string,"id": string,"organization_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"body": string,"created_at"?: string,"id"?: string,"organization_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"body"?: string,"created_at"?: string,"id"?: string,"organization_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "insights_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "insights_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"manifests": {
                  Row: {
                    "analysis_id": string,"dir": string,"ecosystem": string,"id": string,"input_ordinal": number | null,"name": string | null,"negative_zero_fields": (string)[],"organization_id": string,"path": string,"problems": NonNullable<Json>,"project": string,"publication_id": string | null,"publication_key": string,"scripts": NonNullable<Json>,"workspaces": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"dir": string,"ecosystem": string,"id"?: string,"input_ordinal"?: number | null,"name"?: string | null,"negative_zero_fields"?: (string)[],"organization_id": string,"path": string,"problems"?: NonNullable<Json>,"project": string,"publication_id"?: string | null,"publication_key"?: string,"scripts"?: NonNullable<Json>,"workspaces"?: NonNullable<Json>
                  }
                  Update: {
                    "analysis_id"?: string,"dir"?: string,"ecosystem"?: string,"id"?: string,"input_ordinal"?: number | null,"name"?: string | null,"negative_zero_fields"?: (string)[],"organization_id"?: string,"path"?: string,"problems"?: NonNullable<Json>,"project"?: string,"publication_id"?: string | null,"publication_key"?: string,"scripts"?: NonNullable<Json>,"workspaces"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "manifests_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "manifests_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "manifests_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"organizations": {
                  Row: {
                    "created_at": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string
                  }
                  Relationships: [

                  ]
                },"projects": {
                  Row: {
                    "created_at": string,"id": string,"organization_id": string,"repo_name": string,"repo_owner": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"organization_id": string,"repo_name": string,"repo_owner": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"organization_id"?: string,"repo_name"?: string,"repo_owner"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"routes": {
                  Row: {
                    "analysis_id": string,"file_id": string,"id": string,"input_ordinal": number | null,"line": number,"method": string,"negative_zero_fields": (string)[],"organization_id": string,"path": string,"publication_id": string | null,"publication_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"file_id": string,"id"?: string,"input_ordinal"?: number | null,"line": number,"method": string,"negative_zero_fields"?: (string)[],"organization_id": string,"path": string,"publication_id"?: string | null,"publication_key"?: string
                  }
                  Update: {
                    "analysis_id"?: string,"file_id"?: string,"id"?: string,"input_ordinal"?: number | null,"line"?: number,"method"?: string,"negative_zero_fields"?: (string)[],"organization_id"?: string,"path"?: string,"publication_id"?: string | null,"publication_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "routes_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "routes_file_id_organization_id_fkey"
      columns: ["file_id","organization_id"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "routes_file_id_publication_fk"
      columns: ["file_id","organization_id","analysis_id","publication_key"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id","analysis_id","publication_key"]
    },{
      foreignKeyName: "routes_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "routes_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"symbols": {
                  Row: {
                    "analysis_id": string,"documentation": string | null,"end_line": number | null,"export_kind": string | null,"exported": boolean,"file_id": string,"id": string,"input_ordinal": number | null,"kind": string,"line": number,"name": string,"negative_zero_fields": (string)[],"organization_id": string,"parameters": Json | null,"present_fields": (string)[],"publication_id": string | null,"publication_key": string,"return_type": string | null,"signature": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"documentation"?: string | null,"end_line"?: number | null,"export_kind"?: string | null,"exported": boolean,"file_id": string,"id"?: string,"input_ordinal"?: number | null,"kind": string,"line": number,"name": string,"negative_zero_fields"?: (string)[],"organization_id": string,"parameters"?: Json | null,"present_fields"?: (string)[],"publication_id"?: string | null,"publication_key"?: string,"return_type"?: string | null,"signature"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"documentation"?: string | null,"end_line"?: number | null,"export_kind"?: string | null,"exported"?: boolean,"file_id"?: string,"id"?: string,"input_ordinal"?: number | null,"kind"?: string,"line"?: number,"name"?: string,"negative_zero_fields"?: (string)[],"organization_id"?: string,"parameters"?: Json | null,"present_fields"?: (string)[],"publication_id"?: string | null,"publication_key"?: string,"return_type"?: string | null,"signature"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "symbols_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "symbols_file_id_organization_id_fkey"
      columns: ["file_id","organization_id"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id"]
    },{
      foreignKeyName: "symbols_file_id_publication_fk"
      columns: ["file_id","organization_id","analysis_id","publication_key"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id","analysis_id","publication_key"]
    },{
      foreignKeyName: "symbols_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "symbols_publication_fk"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                }

"analysis_compatibility_dependency_extras": {
                  Row: {
                    "analysis_id": string,"input_ordinal": number,"organization_id": string,"project_j": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"input_ordinal": number,"organization_id": string,"project_j": string,"publication_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"input_ordinal"?: number,"organization_id"?: string,"project_j"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_compatibility_depen_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","input_ordinal"]
isOneToOne: true
      referencedRelation: "dependencies"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_depend_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"analysis_compatibility_metadata": {
                  Row: {
                    "analysis_id": string,"configs_json": string,"coverage_json": string | null,"coverage_zero_markers_json": string,"env_declarations_json": string,"layout_json": string,"organization_id": string,"projects_json": string | null,"publication_id": string,"root_j": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"configs_json": string,"coverage_json"?: string | null,"coverage_zero_markers_json"?: string,"env_declarations_json": string,"layout_json": string,"organization_id": string,"projects_json"?: string | null,"publication_id": string,"root_j": string
                  }
                  Update: {
                    "analysis_id"?: string,"configs_json"?: string,"coverage_json"?: string | null,"coverage_zero_markers_json"?: string,"env_declarations_json"?: string,"layout_json"?: string,"organization_id"?: string,"projects_json"?: string | null,"publication_id"?: string,"root_j"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_compatibility_metada_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: true
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"analysis_compatibility_symbol_extras": {
                  Row: {
                    "analysis_id": string,"input_ordinal": number,"is_public_api": boolean | null,"is_public_api_present": boolean,"organization_id": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"input_ordinal": number,"is_public_api"?: boolean | null,"is_public_api_present": boolean,"organization_id": string,"publication_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"input_ordinal"?: number,"is_public_api"?: boolean | null,"is_public_api_present"?: boolean,"organization_id"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_compatibility_symbo_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","input_ordinal"]
isOneToOne: true
      referencedRelation: "symbols"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_symbol_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"analysis_publication_chunks": {
                  Row: {
                    "analysis_id": string,"byte_count": number,"chunk_no": number,"collection": string,"organization_id": string,"payload_digest": string,"publication_id": string,"row_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"byte_count": number,"chunk_no": number,"collection": string,"organization_id": string,"payload_digest": string,"publication_id": string,"row_count": number
                  }
                  Update: {
                    "analysis_id"?: string,"byte_count"?: number,"chunk_no"?: number,"collection"?: string,"organization_id"?: string,"payload_digest"?: string,"publication_id"?: string,"row_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_publication_chunks_organization_id_analysis_id_pu_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"analysis_publication_counts": {
                  Row: {
                    "actual_count": number | null,"analysis_id": string,"collection": string,"expected_count": number,"organization_id": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actual_count"?: number | null,"analysis_id": string,"collection": string,"expected_count": number,"organization_id": string,"publication_id": string
                  }
                  Update: {
                    "actual_count"?: number | null,"analysis_id"?: string,"collection"?: string,"expected_count"?: number,"organization_id"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_publication_counts_organization_id_analysis_id_pu_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },"analysis_publication_attestations": {
                  Row: {
                    "analysis_id": string,"attempt": number,"envelope_digest": string,"freeze_token": string,"frozen_at": string,"id": string,"issued_at": string,"issued_by": unknown,"mapping_version": number,"organization_id": string,"plan_digest": string,"planner_version": number,"prior_publication_id": string | null,"proof": NonNullable<Json>,"publication_id": string,"receipt_digest": string,"validation_result_digest": string,"validator_implementation": string,"validator_version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"attempt": number,"envelope_digest": string,"freeze_token": string,"frozen_at": string,"id"?: string,"issued_at"?: string,"issued_by": unknown,"mapping_version": number,"organization_id": string,"plan_digest": string,"planner_version": number,"prior_publication_id"?: string | null,"proof": NonNullable<Json>,"publication_id": string,"receipt_digest": string,"validation_result_digest": string,"validator_implementation": string,"validator_version": number
                  }
                  Update: {
                    "analysis_id"?: string,"attempt"?: number,"envelope_digest"?: string,"freeze_token"?: string,"frozen_at"?: string,"id"?: string,"issued_at"?: string,"issued_by"?: unknown,"mapping_version"?: number,"organization_id"?: string,"plan_digest"?: string,"planner_version"?: number,"prior_publication_id"?: string | null,"proof"?: NonNullable<Json>,"publication_id"?: string,"receipt_digest"?: string,"validation_result_digest"?: string,"validator_implementation"?: string,"validator_version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_publication_attesta_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","prior_publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    },{
      foreignKeyName: "analysis_publication_attestat_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id","attempt"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id","attempt"]
    }
                  ]
                },"analysis_file_model_roles": {
                  Row: {
                    "analysis_id": string,"created_at": string,"file_id": string,"organization_id": string,"publication_id": string,"role": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"created_at"?: string,"file_id": string,"organization_id": string,"publication_id": string,"role": string
                  }
                  Update: {
                    "analysis_id"?: string,"created_at"?: string,"file_id"?: string,"organization_id"?: string,"publication_id"?: string,"role"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_file_model_roles_file_id_organization_id_analysis_fkey"
      columns: ["file_id","organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["id","organization_id","analysis_id","publication_key"]
    }
                  ]
                },"analysis_publications": {
                  Row: {
                    "absent_reason": string | null,"analysis_id": string,"attempt": number,"base_digest": string | null,"created_at": string,"creation_parameters": Json | null,"envelope_digest": string | null,"envelope_version": number,"expected_manifest": Json | null,"expected_manifest_digest": string | null,"failure_code": string | null,"frozen_at": string | null,"manifest_digest": string | null,"organization_id": string,"parser_version": number,"publication_id": string,"request_id": string | null,"revision_j": string,"sealed_at": string | null,"semantic_digest": string | null,"semantic_version": number | null,"semantics_status": string,"state": string,"validation_policy_id_j": string,"validation_policy_version_j": string,"publication_receipt_digest": string | null
                  }
                  ComputedFields: "publication_receipt_digest"
                  Insert: {
                    "absent_reason"?: string | null,"analysis_id": string,"attempt": number,"base_digest"?: string | null,"created_at"?: string,"creation_parameters"?: Json | null,"envelope_digest"?: string | null,"envelope_version": number,"expected_manifest"?: Json | null,"expected_manifest_digest"?: string | null,"failure_code"?: string | null,"frozen_at"?: string | null,"manifest_digest"?: string | null,"organization_id": string,"parser_version": number,"publication_id": string,"request_id"?: string | null,"revision_j": string,"sealed_at"?: string | null,"semantic_digest"?: string | null,"semantic_version"?: number | null,"semantics_status": string,"state": string,"validation_policy_id_j": string,"validation_policy_version_j": string
                  }
                  Update: {
                    "absent_reason"?: string | null,"analysis_id"?: string,"attempt"?: number,"base_digest"?: string | null,"created_at"?: string,"creation_parameters"?: Json | null,"envelope_digest"?: string | null,"envelope_version"?: number,"expected_manifest"?: Json | null,"expected_manifest_digest"?: string | null,"failure_code"?: string | null,"frozen_at"?: string | null,"manifest_digest"?: string | null,"organization_id"?: string,"parser_version"?: number,"publication_id"?: string,"request_id"?: string | null,"revision_j"?: string,"sealed_at"?: string | null,"semantic_digest"?: string | null,"semantic_version"?: number | null,"semantics_status"?: string,"state"?: string,"validation_policy_id_j"?: string,"validation_policy_version_j"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_publications_analysis_id_organization_id_fkey"
      columns: ["analysis_id","organization_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id","organization_id"]
    }
                  ]
                },
"semantic_assessment_capabilities": {
                  Row: {
                    "analysis_id": string,"capability": string,"context_id": string,"emitted": number,"negative_zero_fields": (string)[],"omitted": number | null,"organization_id": string,"publication_id": string,"status": string,"unit_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"capability": string,"context_id": string,"emitted": number,"negative_zero_fields"?: (string)[],"omitted"?: number | null,"organization_id": string,"publication_id": string,"status": string,"unit_key": string
                  }
                  Update: {
                    "analysis_id"?: string,"capability"?: string,"context_id"?: string,"emitted"?: number,"negative_zero_fields"?: (string)[],"omitted"?: number | null,"organization_id"?: string,"publication_id"?: string,"status"?: string,"unit_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_assessment_capabili_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_assessment_capabili_organization_id_analysis_id__fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","unit_key"]
isOneToOne: false
      referencedRelation: "semantic_assessments"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","unit_key"]
    },{
      foreignKeyName: "semantic_assessment_capabilit_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_assessment_diagnostics": {
                  Row: {
                    "analysis_id": string,"context_id": string,"diagnostic_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"unit_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"diagnostic_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"unit_key": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"diagnostic_id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"unit_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_assessment_diagnost_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_assessment_diagnost_organization_id_analysis_id__fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","unit_key"]
isOneToOne: false
      referencedRelation: "semantic_assessments"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","unit_key"]
    },{
      foreignKeyName: "semantic_assessment_diagnost_organization_id_analysis_id__fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","diagnostic_id"]
isOneToOne: false
      referencedRelation: "semantic_diagnostics"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_assessment_diagnosti_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_assessment_files": {
                  Row: {
                    "analysis_id": string,"context_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"reason_j": string | null,"selection": string,"source_id": string,"syntax": string,"unit_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"reason_j"?: string | null,"selection": string,"source_id": string,"syntax": string,"unit_key": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"reason_j"?: string | null,"selection"?: string,"source_id"?: string,"syntax"?: string,"unit_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_assessment_files_organization_id_analysis_id_pub_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_assessment_files_organization_id_analysis_id_pub_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","unit_key"]
isOneToOne: false
      referencedRelation: "semantic_assessments"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","unit_key"]
    },{
      foreignKeyName: "semantic_assessment_files_organization_id_analysis_id_pub_fkey3"
      columns: ["organization_id","analysis_id","publication_id","source_id"]
isOneToOne: false
      referencedRelation: "semantic_sources"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_assessment_files_organization_id_analysis_id_publ_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_assessments": {
                  Row: {
                    "analysis_id": string,"container_id": string | null,"context_id": string,"input_ordinal": number,"organization_id": string,"publication_id": string,"semantics": string,"unit_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"container_id"?: string | null,"context_id": string,"input_ordinal": number,"organization_id": string,"publication_id": string,"semantics": string,"unit_key": string
                  }
                  Update: {
                    "analysis_id"?: string,"container_id"?: string | null,"context_id"?: string,"input_ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"semantics"?: string,"unit_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_assessments_organization_id_analysis_id_publicat_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_assessments_organization_id_analysis_id_publicat_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_assessments_organization_id_analysis_id_publicati_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_capability_reasons": {
                  Row: {
                    "analysis_id": string,"capability": string,"context_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"reason_j": string,"unit_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"capability": string,"context_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"reason_j": string,"unit_key": string
                  }
                  Update: {
                    "analysis_id"?: string,"capability"?: string,"context_id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"reason_j"?: string,"unit_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_capability_reasons_organization_id_analysis_id_p_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_capability_reasons_organization_id_analysis_id_p_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","unit_key","capability"]
isOneToOne: false
      referencedRelation: "semantic_assessment_capabilities"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","unit_key","capability"]
    },{
      foreignKeyName: "semantic_capability_reasons_organization_id_analysis_id_pu_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_container_roots": {
                  Row: {
                    "analysis_id": string,"container_id": string,"context_id": string,"ordinal": number,"organization_id": string,"path": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"container_id": string,"context_id": string,"ordinal": number,"organization_id": string,"path": string,"publication_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"container_id"?: string,"context_id"?: string,"ordinal"?: number,"organization_id"?: string,"path"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_container_roots_organization_id_analysis_id_publ_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_container_roots_organization_id_analysis_id_publ_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_container_roots_organization_id_analysis_id_publi_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_containers": {
                  Row: {
                    "analysis_id": string,"context_id": string,"coordinate_j": string | null,"declaration_id": string | null,"details_m": string | null,"fingerprint": string | null,"id": string,"input_ordinal": number,"kind": string,"name_j": string,"native_key_j": string,"organization_id": string,"origin_kind": string,"parent_id": string | null,"publication_id": string,"version_j": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"coordinate_j"?: string | null,"declaration_id"?: string | null,"details_m"?: string | null,"fingerprint"?: string | null,"id": string,"input_ordinal": number,"kind": string,"name_j": string,"native_key_j": string,"organization_id": string,"origin_kind": string,"parent_id"?: string | null,"publication_id": string,"version_j"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"coordinate_j"?: string | null,"declaration_id"?: string | null,"details_m"?: string | null,"fingerprint"?: string | null,"id"?: string,"input_ordinal"?: number,"kind"?: string,"name_j"?: string,"native_key_j"?: string,"organization_id"?: string,"origin_kind"?: string,"parent_id"?: string | null,"publication_id"?: string,"version_j"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_containers_organization_id_analysis_id_publicati_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_containers_organization_id_analysis_id_publicati_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","parent_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_containers_organization_id_analysis_id_publicati_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_containers_organization_id_analysis_id_publicatio_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_contexts": {
                  Row: {
                    "analysis_id": string,"analyzer_name_j": string,"analyzer_version_j": string,"dependency_resolution_hash": string,"environment_fingerprint": string,"fact_rules_version_j": string,"generated_policy": string,"id": string,"input_manifest_hash": string,"input_ordinal": number,"language": string,"language_version_j": string | null,"options_m": string,"organization_id": string,"publication_id": string,"repository_key_j": string,"revision_j": string,"target_architecture_j": string | null,"target_os_j": string | null,"tests": string,"toolchain_name_j": string | null,"toolchain_version_j": string | null,"workspace_selection_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"analyzer_name_j": string,"analyzer_version_j": string,"dependency_resolution_hash": string,"environment_fingerprint": string,"fact_rules_version_j": string,"generated_policy": string,"id": string,"input_manifest_hash": string,"input_ordinal": number,"language": string,"language_version_j"?: string | null,"options_m": string,"organization_id": string,"publication_id": string,"repository_key_j": string,"revision_j": string,"target_architecture_j"?: string | null,"target_os_j"?: string | null,"tests": string,"toolchain_name_j"?: string | null,"toolchain_version_j"?: string | null,"workspace_selection_hash": string
                  }
                  Update: {
                    "analysis_id"?: string,"analyzer_name_j"?: string,"analyzer_version_j"?: string,"dependency_resolution_hash"?: string,"environment_fingerprint"?: string,"fact_rules_version_j"?: string,"generated_policy"?: string,"id"?: string,"input_manifest_hash"?: string,"input_ordinal"?: number,"language"?: string,"language_version_j"?: string | null,"options_m"?: string,"organization_id"?: string,"publication_id"?: string,"repository_key_j"?: string,"revision_j"?: string,"target_architecture_j"?: string | null,"target_os_j"?: string | null,"tests"?: string,"toolchain_name_j"?: string | null,"toolchain_version_j"?: string | null,"workspace_selection_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_contexts_organization_id_analysis_id_publication__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_declaration_sites": {
                  Row: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"extent_span_no": number,"name_span_no": number | null,"ordinal": number,"organization_id": string,"publication_id": string,"role": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"extent_span_no": number,"name_span_no"?: number | null,"ordinal": number,"organization_id": string,"publication_id": string,"role": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"declaration_id"?: string,"extent_span_no"?: number,"name_span_no"?: number | null,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"role"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_declaration_sites_organization_id_analysis_id_pu_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_declaration_sites_organization_id_analysis_id_pu_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_declaration_sites_organization_id_analysis_id_pu_fkey3"
      columns: ["organization_id","analysis_id","publication_id","extent_span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_declaration_sites_organization_id_analysis_id_pu_fkey4"
      columns: ["organization_id","analysis_id","publication_id","name_span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_declaration_sites_organization_id_analysis_id_pub_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_declarations": {
                  Row: {
                    "analysis_id": string,"container_id": string,"context_id": string,"details_m": string | null,"documentation_j": string | null,"exported": boolean | null,"external_native_key_j": string | null,"id": string,"input_ordinal": number,"kind": string,"name_j": string | null,"organization_id": string,"origin_kind": string,"owner_id": string | null,"publication_id": string,"synthetic_rule_j": string | null,"type_use_no": number | null,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"container_id": string,"context_id": string,"details_m"?: string | null,"documentation_j"?: string | null,"exported"?: boolean | null,"external_native_key_j"?: string | null,"id": string,"input_ordinal": number,"kind": string,"name_j"?: string | null,"organization_id": string,"origin_kind": string,"owner_id"?: string | null,"publication_id": string,"synthetic_rule_j"?: string | null,"type_use_no"?: number | null,"visibility": string
                  }
                  Update: {
                    "analysis_id"?: string,"container_id"?: string,"context_id"?: string,"details_m"?: string | null,"documentation_j"?: string | null,"exported"?: boolean | null,"external_native_key_j"?: string | null,"id"?: string,"input_ordinal"?: number,"kind"?: string,"name_j"?: string | null,"organization_id"?: string,"origin_kind"?: string,"owner_id"?: string | null,"publication_id"?: string,"synthetic_rule_j"?: string | null,"type_use_no"?: number | null,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_declarations_organization_id_analysis_id_publica_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_declarations_organization_id_analysis_id_publica_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_declarations_organization_id_analysis_id_publica_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","owner_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_declarations_organization_id_analysis_id_publica_fkey4"
      columns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
isOneToOne: false
      referencedRelation: "semantic_type_uses"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
    },{
      foreignKeyName: "semantic_declarations_organization_id_analysis_id_publicat_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_diagnostics": {
                  Row: {
                    "analysis_id": string,"code_j": string,"context_id": string,"id": string,"input_ordinal": number,"message_j": string,"organization_id": string,"phase": string,"publication_id": string,"severity": string,"span_no": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"code_j": string,"context_id": string,"id": string,"input_ordinal": number,"message_j": string,"organization_id": string,"phase": string,"publication_id": string,"severity": string,"span_no"?: number | null
                  }
                  Update: {
                    "analysis_id"?: string,"code_j"?: string,"context_id"?: string,"id"?: string,"input_ordinal"?: number,"message_j"?: string,"organization_id"?: string,"phase"?: string,"publication_id"?: string,"severity"?: string,"span_no"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_diagnostics_organization_id_analysis_id_publicat_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_diagnostics_organization_id_analysis_id_publicat_fkey2"
      columns: ["organization_id","analysis_id","publication_id","span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_diagnostics_organization_id_analysis_id_publicati_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_evidence": {
                  Row: {
                    "analysis_id": string,"context_id": string,"evidence_no": number,"kind": string,"organization_id": string,"publication_id": string,"rule_j": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"evidence_no": number,"kind": string,"organization_id": string,"publication_id": string,"rule_j": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"evidence_no"?: number,"kind"?: string,"organization_id"?: string,"publication_id"?: string,"rule_j"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_evidence_organization_id_analysis_id_publication__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    },{
      foreignKeyName: "semantic_evidence_organization_id_analysis_id_publication_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    }
                  ]
                },
"semantic_evidence_premises": {
                  Row: {
                    "analysis_id": string,"container_id": string | null,"context_id": string,"declaration_id": string | null,"evidence_no": number,"occurrence_id": string | null,"ordinal": number,"organization_id": string,"publication_id": string,"relation_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"container_id"?: string | null,"context_id": string,"declaration_id"?: string | null,"evidence_no": number,"occurrence_id"?: string | null,"ordinal": number,"organization_id": string,"publication_id": string,"relation_id"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"container_id"?: string | null,"context_id"?: string,"declaration_id"?: string | null,"evidence_no"?: number,"occurrence_id"?: string | null,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"relation_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pu_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pu_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
isOneToOne: false
      referencedRelation: "semantic_evidence"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
    },{
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pu_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pu_fkey4"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pu_fkey5"
      columns: ["organization_id","analysis_id","publication_id","context_id","occurrence_id"]
isOneToOne: false
      referencedRelation: "semantic_occurrences"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pu_fkey6"
      columns: ["organization_id","analysis_id","publication_id","context_id","relation_id"]
isOneToOne: false
      referencedRelation: "semantic_relations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_evidence_premises_organization_id_analysis_id_pub_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_evidence_spans": {
                  Row: {
                    "analysis_id": string,"context_id": string,"evidence_no": number,"ordinal": number,"organization_id": string,"publication_id": string,"span_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"evidence_no": number,"ordinal": number,"organization_id": string,"publication_id": string,"span_no": number
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"evidence_no"?: number,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"span_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_evidence_spans_organization_id_analysis_id_publi_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_evidence_spans_organization_id_analysis_id_publi_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
isOneToOne: false
      referencedRelation: "semantic_evidence"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
    },{
      foreignKeyName: "semantic_evidence_spans_organization_id_analysis_id_publi_fkey3"
      columns: ["organization_id","analysis_id","publication_id","span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_evidence_spans_organization_id_analysis_id_public_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_incomplete_targets": {
                  Row: {
                    "analysis_id": string,"context_id": string,"occurrence_id": string,"organization_id": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"occurrence_id": string,"organization_id": string,"publication_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"occurrence_id"?: string,"organization_id"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_incomplete_targets_organization_id_analysis_id_p_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_incomplete_targets_organization_id_analysis_id_p_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","occurrence_id"]
isOneToOne: true
      referencedRelation: "semantic_occurrences"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_incomplete_targets_organization_id_analysis_id_pu_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_memberships": {
                  Row: {
                    "analysis_id": string,"container_id": string,"context_id": string,"input_ordinal": number,"organization_id": string,"publication_id": string,"role": string,"source_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"container_id": string,"context_id": string,"input_ordinal": number,"organization_id": string,"publication_id": string,"role": string,"source_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"container_id"?: string,"context_id"?: string,"input_ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"role"?: string,"source_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_memberships_organization_id_analysis_id_publicat_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_memberships_organization_id_analysis_id_publicat_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_memberships_organization_id_analysis_id_publicat_fkey3"
      columns: ["organization_id","analysis_id","publication_id","source_id"]
isOneToOne: false
      referencedRelation: "semantic_sources"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_memberships_organization_id_analysis_id_publicati_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_occurrence_targets": {
                  Row: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"occurrence_id": string,"occurrence_kind": string,"ordinal": number,"organization_id": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"occurrence_id": string,"occurrence_kind"?: string,"ordinal": number,"organization_id": string,"publication_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"declaration_id"?: string,"occurrence_id"?: string,"occurrence_kind"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_occurrence_targets_organization_id_analysis_id_p_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_occurrence_targets_organization_id_analysis_id_p_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","occurrence_id","occurrence_kind"]
isOneToOne: false
      referencedRelation: "semantic_occurrences"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","kind"]
    },{
      foreignKeyName: "semantic_occurrence_targets_organization_id_analysis_id_p_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_occurrence_targets_organization_id_analysis_id_pu_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_occurrence_type_arguments": {
                  Row: {
                    "analysis_id": string,"context_id": string,"occurrence_id": string,"occurrence_kind": string,"ordinal": number,"organization_id": string,"publication_id": string,"type_use_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"occurrence_id": string,"occurrence_kind"?: string,"ordinal": number,"organization_id": string,"publication_id": string,"type_use_no": number
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"occurrence_id"?: string,"occurrence_kind"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"type_use_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_occurrence_type_arg_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_occurrence_type_arg_organization_id_analysis_id__fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","occurrence_id","occurrence_kind"]
isOneToOne: false
      referencedRelation: "semantic_occurrences"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","kind"]
    },{
      foreignKeyName: "semantic_occurrence_type_arg_organization_id_analysis_id__fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
isOneToOne: false
      referencedRelation: "semantic_type_uses"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
    },{
      foreignKeyName: "semantic_occurrence_type_argu_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_occurrences": {
                  Row: {
                    "analysis_id": string,"callee_reference_id": string | null,"callee_reference_kind": string,"callee_span_no": number | null,"context_id": string,"dispatch": string | null,"enclosing_declaration_id": string | null,"evidence_no": number | null,"form": string | null,"id": string,"input_ordinal": number,"kind": string,"organization_id": string,"publication_id": string,"resolution_no": number | null,"role": string | null,"runtime_evidence_no": number | null,"runtime_exhaustive": boolean | null,"runtime_reason_j": string | null,"runtime_status": string | null,"selected_signature_id": string | null,"span_no": number,"spelling_j": string | null,"static_resolution_no": number | null,"static_target_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"callee_reference_id"?: string | null,"callee_reference_kind"?: string,"callee_span_no"?: number | null,"context_id": string,"dispatch"?: string | null,"enclosing_declaration_id"?: string | null,"evidence_no"?: number | null,"form"?: string | null,"id": string,"input_ordinal": number,"kind": string,"organization_id": string,"publication_id": string,"resolution_no"?: number | null,"role"?: string | null,"runtime_evidence_no"?: number | null,"runtime_exhaustive"?: boolean | null,"runtime_reason_j"?: string | null,"runtime_status"?: string | null,"selected_signature_id"?: string | null,"span_no": number,"spelling_j"?: string | null,"static_resolution_no"?: number | null,"static_target_id"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"callee_reference_id"?: string | null,"callee_reference_kind"?: string,"callee_span_no"?: number | null,"context_id"?: string,"dispatch"?: string | null,"enclosing_declaration_id"?: string | null,"evidence_no"?: number | null,"form"?: string | null,"id"?: string,"input_ordinal"?: number,"kind"?: string,"organization_id"?: string,"publication_id"?: string,"resolution_no"?: number | null,"role"?: string | null,"runtime_evidence_no"?: number | null,"runtime_exhaustive"?: boolean | null,"runtime_reason_j"?: string | null,"runtime_status"?: string | null,"selected_signature_id"?: string | null,"span_no"?: number,"spelling_j"?: string | null,"static_resolution_no"?: number | null,"static_target_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publica_fkey10"
      columns: ["organization_id","analysis_id","publication_id","span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publica_fkey11"
      columns: ["organization_id","analysis_id","publication_id","callee_span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","enclosing_declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
isOneToOne: false
      referencedRelation: "semantic_evidence"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey4"
      columns: ["organization_id","analysis_id","publication_id","context_id","runtime_evidence_no"]
isOneToOne: false
      referencedRelation: "semantic_evidence"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey5"
      columns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
isOneToOne: false
      referencedRelation: "semantic_resolutions"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey6"
      columns: ["organization_id","analysis_id","publication_id","context_id","static_resolution_no"]
isOneToOne: false
      referencedRelation: "semantic_resolutions"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey7"
      columns: ["organization_id","analysis_id","publication_id","context_id","callee_reference_id","callee_reference_kind"]
isOneToOne: false
      referencedRelation: "semantic_occurrences"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","kind"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey8"
      columns: ["organization_id","analysis_id","publication_id","context_id","selected_signature_id","static_target_id"]
isOneToOne: false
      referencedRelation: "semantic_signatures"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","declaration_id"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicat_fkey9"
      columns: ["organization_id","analysis_id","publication_id","context_id","static_resolution_no","static_target_id"]
isOneToOne: false
      referencedRelation: "semantic_resolution_targets"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","resolution_no","declaration_id"]
    },{
      foreignKeyName: "semantic_occurrences_organization_id_analysis_id_publicati_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_relations": {
                  Row: {
                    "analysis_id": string,"context_id": string,"details_m": string | null,"evidence_no": number | null,"from_container_id": string | null,"from_declaration_id": string | null,"from_kind": string | null,"id": string,"input_ordinal": number,"kind": string,"mode": string | null,"organization_id": string,"publication_id": string,"span_no": number | null,"subject_type_use_no": number | null,"to_container_id": string | null,"to_declaration_id": string | null,"to_kind": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"details_m"?: string | null,"evidence_no"?: number | null,"from_container_id"?: string | null,"from_declaration_id"?: string | null,"from_kind"?: string | null,"id": string,"input_ordinal": number,"kind": string,"mode"?: string | null,"organization_id": string,"publication_id": string,"span_no"?: number | null,"subject_type_use_no"?: number | null,"to_container_id"?: string | null,"to_declaration_id"?: string | null,"to_kind"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"details_m"?: string | null,"evidence_no"?: number | null,"from_container_id"?: string | null,"from_declaration_id"?: string | null,"from_kind"?: string | null,"id"?: string,"input_ordinal"?: number,"kind"?: string,"mode"?: string | null,"organization_id"?: string,"publication_id"?: string,"span_no"?: number | null,"subject_type_use_no"?: number | null,"to_container_id"?: string | null,"to_declaration_id"?: string | null,"to_kind"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","from_container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","to_container_id"]
isOneToOne: false
      referencedRelation: "semantic_containers"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey4"
      columns: ["organization_id","analysis_id","publication_id","context_id","from_declaration_id","from_kind"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","kind"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey5"
      columns: ["organization_id","analysis_id","publication_id","context_id","to_declaration_id","to_kind"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","kind"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey6"
      columns: ["organization_id","analysis_id","publication_id","context_id","subject_type_use_no"]
isOneToOne: false
      referencedRelation: "semantic_type_uses"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey7"
      columns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
isOneToOne: false
      referencedRelation: "semantic_evidence"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","evidence_no"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publicatio_fkey8"
      columns: ["organization_id","analysis_id","publication_id","span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_relations_organization_id_analysis_id_publication_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_resolution_targets": {
                  Row: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"resolution_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"resolution_no": number
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"declaration_id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"resolution_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_resolution_targets_organization_id_analysis_id_p_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_resolution_targets_organization_id_analysis_id_p_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
isOneToOne: false
      referencedRelation: "semantic_resolutions"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
    },{
      foreignKeyName: "semantic_resolution_targets_organization_id_analysis_id_p_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_resolution_targets_organization_id_analysis_id_pu_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_resolutions": {
                  Row: {
                    "analysis_id": string,"candidates_complete": boolean | null,"context_id": string,"organization_id": string,"publication_id": string,"reason_j": string | null,"resolution_no": number,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"candidates_complete"?: boolean | null,"context_id": string,"organization_id": string,"publication_id": string,"reason_j"?: string | null,"resolution_no": number,"status": string
                  }
                  Update: {
                    "analysis_id"?: string,"candidates_complete"?: boolean | null,"context_id"?: string,"organization_id"?: string,"publication_id"?: string,"reason_j"?: string | null,"resolution_no"?: number,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_resolutions_organization_id_analysis_id_publicat_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_resolutions_organization_id_analysis_id_publicati_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_signature_parameters": {
                  Row: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"declaration_kind": string,"list_kind": string,"ordinal": number,"organization_id": string,"owner_declaration_id": string,"publication_id": string,"signature_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"declaration_kind": string,"list_kind": string,"ordinal": number,"organization_id": string,"owner_declaration_id": string,"publication_id": string,"signature_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"declaration_id"?: string,"declaration_kind"?: string,"list_kind"?: string,"ordinal"?: number,"organization_id"?: string,"owner_declaration_id"?: string,"publication_id"?: string,"signature_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_signature_parameter_organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_signature_parameter_organization_id_analysis_id__fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","signature_id","owner_declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_signatures"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","declaration_id"]
    },{
      foreignKeyName: "semantic_signature_parameter_organization_id_analysis_id__fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id","owner_declaration_id","declaration_kind"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","owner_id","kind"]
    },{
      foreignKeyName: "semantic_signature_parameters_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_signature_returns": {
                  Row: {
                    "analysis_id": string,"context_id": string,"declaration_id": string | null,"declaration_kind": string | null,"ordinal": number,"organization_id": string,"owner_declaration_id": string,"publication_id": string,"signature_id": string,"type_use_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"declaration_id"?: string | null,"declaration_kind"?: string | null,"ordinal": number,"organization_id": string,"owner_declaration_id": string,"publication_id": string,"signature_id": string,"type_use_no": number
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"declaration_id"?: string | null,"declaration_kind"?: string | null,"ordinal"?: number,"organization_id"?: string,"owner_declaration_id"?: string,"publication_id"?: string,"signature_id"?: string,"type_use_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_signature_returns_organization_id_analysis_id_pu_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_signature_returns_organization_id_analysis_id_pu_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","signature_id","owner_declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_signatures"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","declaration_id"]
    },{
      foreignKeyName: "semantic_signature_returns_organization_id_analysis_id_pu_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id","owner_declaration_id","declaration_kind"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","owner_id","kind"]
    },{
      foreignKeyName: "semantic_signature_returns_organization_id_analysis_id_pu_fkey4"
      columns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
isOneToOne: false
      referencedRelation: "semantic_type_uses"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
    },{
      foreignKeyName: "semantic_signature_returns_organization_id_analysis_id_pub_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_signatures": {
                  Row: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"id": string,"ordinal": number,"organization_id": string,"publication_id": string,"receiver_mode": string | null,"receiver_parameter_id": string | null,"receiver_parameter_kind": string,"receiver_type_use_no": number | null,"span_no": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"declaration_id": string,"id": string,"ordinal": number,"organization_id": string,"publication_id": string,"receiver_mode"?: string | null,"receiver_parameter_id"?: string | null,"receiver_parameter_kind"?: string,"receiver_type_use_no"?: number | null,"span_no"?: number | null
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"declaration_id"?: string,"id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"receiver_mode"?: string | null,"receiver_parameter_id"?: string | null,"receiver_parameter_kind"?: string,"receiver_type_use_no"?: number | null,"span_no"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_signatures_organization_id_analysis_id_publicati_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_signatures_organization_id_analysis_id_publicati_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_signatures_organization_id_analysis_id_publicati_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","receiver_type_use_no"]
isOneToOne: false
      referencedRelation: "semantic_type_uses"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
    },{
      foreignKeyName: "semantic_signatures_organization_id_analysis_id_publicati_fkey4"
      columns: ["organization_id","analysis_id","publication_id","context_id","receiver_parameter_id","declaration_id","receiver_parameter_kind"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id","owner_id","kind"]
    },{
      foreignKeyName: "semantic_signatures_organization_id_analysis_id_publicati_fkey5"
      columns: ["organization_id","analysis_id","publication_id","span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_signatures_organization_id_analysis_id_publicatio_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_sources": {
                  Row: {
                    "analysis_id": string,"bytes": number,"generated": boolean,"id": string,"input_ordinal": number,"negative_zero_fields": (string)[],"organization_id": string,"path": string,"publication_id": string,"sha256": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"bytes": number,"generated": boolean,"id": string,"input_ordinal": number,"negative_zero_fields"?: (string)[],"organization_id": string,"path": string,"publication_id": string,"sha256": string
                  }
                  Update: {
                    "analysis_id"?: string,"bytes"?: number,"generated"?: boolean,"id"?: string,"input_ordinal"?: number,"negative_zero_fields"?: (string)[],"organization_id"?: string,"path"?: string,"publication_id"?: string,"sha256"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_sources_organization_id_analysis_id_publication_i_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_spans": {
                  Row: {
                    "analysis_id": string,"end_byte": number,"end_column": number,"end_line": number,"end_negative_zero_fields": (string)[],"negative_zero_fields": (string)[],"organization_id": string,"publication_id": string,"source_id": string,"span_no": number,"start_byte": number,"start_column": number,"start_line": number,"start_negative_zero_fields": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"end_byte": number,"end_column": number,"end_line": number,"end_negative_zero_fields"?: (string)[],"negative_zero_fields"?: (string)[],"organization_id": string,"publication_id": string,"source_id": string,"span_no": number,"start_byte": number,"start_column": number,"start_line": number,"start_negative_zero_fields"?: (string)[]
                  }
                  Update: {
                    "analysis_id"?: string,"end_byte"?: number,"end_column"?: number,"end_line"?: number,"end_negative_zero_fields"?: (string)[],"negative_zero_fields"?: (string)[],"organization_id"?: string,"publication_id"?: string,"source_id"?: string,"span_no"?: number,"start_byte"?: number,"start_column"?: number,"start_line"?: number,"start_negative_zero_fields"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_spans_organization_id_analysis_id_publication_id__fkey"
      columns: ["organization_id","analysis_id","publication_id","source_id"]
isOneToOne: false
      referencedRelation: "semantic_sources"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_spans_organization_id_analysis_id_publication_id_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_synthetic_bases": {
                  Row: {
                    "analysis_id": string,"basis_id": string,"context_id": string,"declaration_id": string,"ordinal": number,"organization_id": string,"publication_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"basis_id": string,"context_id": string,"declaration_id": string,"ordinal": number,"organization_id": string,"publication_id": string
                  }
                  Update: {
                    "analysis_id"?: string,"basis_id"?: string,"context_id"?: string,"declaration_id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_synthetic_bases_organization_id_analysis_id_publ_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_synthetic_bases_organization_id_analysis_id_publ_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","declaration_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_synthetic_bases_organization_id_analysis_id_publ_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","basis_id"]
isOneToOne: false
      referencedRelation: "semantic_declarations"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","id"]
    },{
      foreignKeyName: "semantic_synthetic_bases_organization_id_analysis_id_publi_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_type_names": {
                  Row: {
                    "analysis_id": string,"context_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"resolution_no": number,"spelling_j": string,"type_use_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"ordinal": number,"organization_id": string,"publication_id": string,"resolution_no": number,"spelling_j": string,"type_use_no": number
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"ordinal"?: number,"organization_id"?: string,"publication_id"?: string,"resolution_no"?: number,"spelling_j"?: string,"type_use_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_type_names_organization_id_analysis_id_publicati_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_type_names_organization_id_analysis_id_publicati_fkey2"
      columns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
isOneToOne: false
      referencedRelation: "semantic_type_uses"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","type_use_no"]
    },{
      foreignKeyName: "semantic_type_names_organization_id_analysis_id_publicati_fkey3"
      columns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
isOneToOne: false
      referencedRelation: "semantic_resolutions"
      referencedColumns: ["organization_id","analysis_id","publication_id","context_id","resolution_no"]
    },{
      foreignKeyName: "semantic_type_names_organization_id_analysis_id_publicatio_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
"semantic_type_uses": {
                  Row: {
                    "analysis_id": string,"context_id": string,"details_m": string | null,"key_j": string | null,"key_present": boolean,"organization_id": string,"origin": string,"publication_id": string,"span_no": number | null,"text_j": string,"type_use_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"context_id": string,"details_m"?: string | null,"key_j"?: string | null,"key_present": boolean,"organization_id": string,"origin": string,"publication_id": string,"span_no"?: number | null,"text_j": string,"type_use_no": number
                  }
                  Update: {
                    "analysis_id"?: string,"context_id"?: string,"details_m"?: string | null,"key_j"?: string | null,"key_present"?: boolean,"organization_id"?: string,"origin"?: string,"publication_id"?: string,"span_no"?: number | null,"text_j"?: string,"type_use_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semantic_type_uses_organization_id_analysis_id_publicatio_fkey1"
      columns: ["organization_id","analysis_id","publication_id","context_id"]
isOneToOne: false
      referencedRelation: "semantic_contexts"
      referencedColumns: ["organization_id","analysis_id","publication_id","id"]
    },{
      foreignKeyName: "semantic_type_uses_organization_id_analysis_id_publicatio_fkey2"
      columns: ["organization_id","analysis_id","publication_id","span_no"]
isOneToOne: false
      referencedRelation: "semantic_spans"
      referencedColumns: ["organization_id","analysis_id","publication_id","span_no"]
    },{
      foreignKeyName: "semantic_type_uses_organization_id_analysis_id_publication_fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },

"analysis_compatibility_text_overrides": {
                  Row: {
                    "analysis_id": string,"collection": string,"config_references_ordinal": number | null,"dependencies_ordinal": number | null,"edges_ordinal": number | null,"entry_points_ordinal": number | null,"field_path": string,"files_ordinal": number | null,"input_ordinal": number,"manifests_ordinal": number | null,"organization_id": string,"publication_id": string,"routes_ordinal": number | null,"symbols_ordinal": number | null,"value_j": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"collection": string,"config_references_ordinal"?: number | null,"dependencies_ordinal"?: number | null,"edges_ordinal"?: number | null,"entry_points_ordinal"?: number | null,"field_path": string,"files_ordinal"?: number | null,"input_ordinal": number,"manifests_ordinal"?: number | null,"organization_id": string,"publication_id": string,"routes_ordinal"?: number | null,"symbols_ordinal"?: number | null,"value_j": string
                  }
                  Update: {
                    "analysis_id"?: string,"collection"?: string,"config_references_ordinal"?: number | null,"dependencies_ordinal"?: number | null,"edges_ordinal"?: number | null,"entry_points_ordinal"?: number | null,"field_path"?: string,"files_ordinal"?: number | null,"input_ordinal"?: number,"manifests_ordinal"?: number | null,"organization_id"?: string,"publication_id"?: string,"routes_ordinal"?: number | null,"symbols_ordinal"?: number | null,"value_j"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey1"
      columns: ["organization_id","analysis_id","publication_id","files_ordinal"]
isOneToOne: false
      referencedRelation: "files"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey2"
      columns: ["organization_id","analysis_id","publication_id","edges_ordinal"]
isOneToOne: false
      referencedRelation: "edges"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey3"
      columns: ["organization_id","analysis_id","publication_id","routes_ordinal"]
isOneToOne: false
      referencedRelation: "routes"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey4"
      columns: ["organization_id","analysis_id","publication_id","symbols_ordinal"]
isOneToOne: false
      referencedRelation: "symbols"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey5"
      columns: ["organization_id","analysis_id","publication_id","manifests_ordinal"]
isOneToOne: false
      referencedRelation: "manifests"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey6"
      columns: ["organization_id","analysis_id","publication_id","dependencies_ordinal"]
isOneToOne: false
      referencedRelation: "dependencies"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey7"
      columns: ["organization_id","analysis_id","publication_id","config_references_ordinal"]
isOneToOne: false
      referencedRelation: "config_references"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text__organization_id_analysis_id__fkey8"
      columns: ["organization_id","analysis_id","publication_id","entry_points_ordinal"]
isOneToOne: false
      referencedRelation: "entry_points"
      referencedColumns: ["organization_id","analysis_id","publication_id","input_ordinal"]
    },{
      foreignKeyName: "analysis_compatibility_text_o_organization_id_analysis_id__fkey"
      columns: ["organization_id","analysis_id","publication_id"]
isOneToOne: false
      referencedRelation: "analysis_publications"
      referencedColumns: ["organization_id","analysis_id","publication_id"]
    }
                  ]
                },
}
          Views: {
            [_ in never]: never
          }
          Functions: {
"cancel_analysis_publication":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_organization_id": string,"p_publication_id": string }; Returns: undefined
                           },
"claim_managed_ingestion": { Args: { p_analysis: string }; Returns: Json }
"enqueue_semantic_index": { Args: { p_org: string; p_analysis: string; p_identity: Json; p_space: string; p_policy: string; p_mode: string }; Returns: string }
"semantic_index_status": { Args: { p_org: string; p_analysis: string; p_publication: string; p_space: string; p_policy: string }; Returns: Json }
"search_semantic_candidates": { Args: { p_org: string; p_analysis: string; p_publication: string; p_space: string; p_policy: string; p_vector: string; p_top_k: number }; Returns: Json }
"begin_managed_ingestion": { Args: { p_analysis: string; p_org: string; p_run: string }; Returns: boolean }
"end_managed_ingestion": { Args: { p_analysis: string; p_org: string; p_run: string; p_cancel: boolean }; Returns: undefined }
"create_managed_ingestion_publication": {
  Args: { p_analysis_id: string; p_organization_id: string; p_request_id: string; p_metadata: Json; p_counts: Json };
  Returns: Json
}
"fail_analysis_publication":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_code": string,"p_organization_id": string,"p_publication_id": string }; Returns: undefined
                           },
"write_analysis_publication_chunk":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_chunk_no": number,"p_digest": string,"p_organization_id": string,"p_payload": string,"p_publication_id": string }; Returns: Json
                           }
"write_publication_chunk_rows":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_chunk_no": number,"p_digest": string,"p_organization_id": string,"p_payload": string,"p_publication_id": string }; Returns: Json
                           }
"terminate_analysis_candidate":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_code": string,"p_organization_id": string,"p_publication_id": string,"p_state": string }; Returns: undefined
                           },
"freeze_publication":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_manifest_digest": string,"p_organization_id": string,"p_publication_id": string }; Returns: Json
                           },
"install_publication_plan":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_manifest": Json,"p_organization_id": string,"p_publication_id": string }; Returns: Json
                           },
"seal_publication":
{ Args: { "p_analysis": string,"p_attempt": number,"p_attestation": string,"p_org": string,"p_prior": string,"p_publication": string }; Returns: Json
                           },
"attest_frozen_publication":
{ Args: { "p_analysis": string,"p_attempt": number,"p_org": string,"p_proof": Json,"p_publication": string }; Returns: Json
                           },
"check_publication_attestation":
{ Args: { "p": Omit<Database["public"]['Tables']["analysis_publications"]['Row'], Database["public"]['Tables']["analysis_publications"]['ComputedFields']>,"proof": Json }; Returns: undefined
                           },
"publication_receipt_digest":
{ Args: { "p": Omit<Database["public"]['Tables']["analysis_publications"]['Row'], Database["public"]['Tables']["analysis_publications"]['ComputedFields']> }; Returns: string
                           },
"validator_frozen_publication":
{ Args: { "p_analysis": string,"p_org": string,"p_publication": string }; Returns: boolean
                           },
"persist_analysis_file_model_role":
{ Args: { "p_analysis": string,"p_file": string,"p_org": string,"p_publication": string,"p_role": string }; Returns: string
                           },
"read_serving_publication_page":
{ Args: { "p_after": Json,"p_analysis": string,"p_attempt": number,"p_family": string,"p_freeze_token": string,"p_limit": number,"p_org": string,"p_publication": string }; Returns: Json
                           },
"read_serving_publication_batch":
{ Args: { "p_after": Json,"p_analysis": string,"p_attempt": number,"p_family": string,"p_freeze_token": string,"p_limit": number,"p_pages": number,"p_org": string,"p_publication": string }; Returns: Json
                           },
"read_serving_publication":
{ Args: { "p_analysis": string,"p_org": string }; Returns: Json
                           },
"create_analysis_publication":
{ Args: { "p_analysis_id": string,"p_counts": Json,"p_metadata": Json,"p_organization_id": string,"p_request_id": string }; Returns: Json
                           },
"publication_writer_lock":
{ Args: { "p_analysis_id": string,"p_attempt": number,"p_organization_id": string,"p_publication_id": string }; Returns: {
              "absent_reason": string | null,
"analysis_id": string,
"attempt": number,
"base_digest": string | null,
"created_at": string,
"creation_parameters": Json | null,
"envelope_digest": string | null,
"envelope_version": number,
"expected_manifest": Json | null,
"expected_manifest_digest": string | null,
"failure_code": string | null,
"frozen_at": string | null,
"manifest_digest": string | null,
"organization_id": string,
"parser_version": number,
"publication_id": string,
"request_id": string | null,
"revision_j": string,
"sealed_at": string | null,
"semantic_digest": string | null,
"semantic_version": number | null,
"semantics_status": string,
"state": string,
"validation_policy_id_j": string,
"validation_policy_version_j": string
            }
                          SetofOptions: {
        from: "*"
        to: "analysis_publications"
        isOneToOne: true
        isSetofReturn: false
      } },
            "content_security_lock":
{ Args: { "p_content_hash": string,"p_organization_id": string }; Returns: undefined
                           },
"delete_orphaned_file_contents":
{ Args: { "p_batch_size"?: number,"p_grace_period"?: string,"p_organization_id"?: string }; Returns: {
              "content_hash": string,"organization_id": string,"size": number
            }[]
                           },
"insert_config_references":
{ Args: { "p_analysis_id": string,"p_references": Json }; Returns: number
                           },
"insert_dependencies":
{ Args: { "p_analysis_id": string,"p_dependencies": Json }; Returns: number
                           },
"insert_edges":
{ Args: { "p_analysis_id": string,"p_edges": Json }; Returns: number
                           },
"insert_entry_points":
{ Args: { "p_analysis_id": string,"p_entries": Json }; Returns: number
                           },
"insert_file_roles":
{ Args: { "p_analysis_id": string,"p_roles": Json }; Returns: number
                           },
"insert_manifests":
{ Args: { "p_analysis_id": string,"p_manifests": Json }; Returns: number
                           },
"insert_routes":
{ Args: { "p_analysis_id": string,"p_routes": Json }; Returns: number
                           },
"insert_symbols":
{ Args: { "p_analysis_id": string,"p_symbols": Json }; Returns: number
                           },
"prune_ai_cache":
{ Args: { "p_batch_size"?: number,"p_cap_rows"?: number,"p_max_deletions"?: number,"p_organization_id"?: string }; Returns: {
              "body_bytes_deleted": number,"cap_evicted_rows_deleted": number,"expired_rows_deleted": number,"organization_id": string
            }[]
                           }

"analysis_publication_visible":
{ Args: { "p_analysis_id": string,"p_organization_id": string,"p_publication_id": string }; Returns: boolean
                           },
"semantic_json_text":
{ Args: { "expected": string,"v": string }; Returns: boolean
                           },
"semantic_zero_markers":
{ Args: { "allowed": (string)[],"markers": (string)[],"zero_fields": (string)[] }; Returns: boolean
                           }

"semantic_repository_path":
{ Args: { "allow_root": boolean,"v": string }; Returns: boolean
                           },
}
          Enums: {
            "analysis_stage": "fetch"|"select"|"parse"|"store","analysis_status": "queued"|"running"|"complete"|"failed"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {

          }
        },"public": {
          Enums: {
            "analysis_stage": ["fetch", "select", "parse", "store"],"analysis_status": ["queued", "running", "complete", "failed"]
          }
        }
} as const

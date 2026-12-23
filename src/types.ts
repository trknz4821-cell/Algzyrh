export type UserRole = 'admin' | 'teacher' | 'student';
export type PrincipalType = 'sysadmin' | 'school_admin' | 'teacher' | 'student';

export interface SchoolAdminPermissions {
  manage_codes: boolean;
  manage_recovery: boolean;
  manage_teachers: boolean;
  manage_students: boolean;
  manage_structure: boolean;
  manage_sections: boolean;
  view_tasks: boolean;
  view_audit: boolean;
}

export interface SchoolAdminAccount {
  id: string;
  username: string;
  full_name: string;
  permissions: SchoolAdminPermissions;
  status: 'active' | 'suspended';
  created_at: string;
  updated_at: string;
}

export interface CustomSection {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon_key: string;
  sort_order: number;
  is_visible: number;
  view_scope: 'all' | 'teachers' | 'students' | 'admins' | 'classes';
  allowed_class_ids: string[];
  edit_scope: 'sysadmin' | 'school_admin' | 'teachers';
  can_edit: boolean;
  pages_count?: number;
  blocks_count?: number;
  created_at: string;
  updated_at: string;
}

export interface SectionPage {
  id: string;
  section_id: string;
  parent_page_id: string | null;
  title: string;
  summary: string | null;
  sort_order: number;
  is_visible: number;
  created_at: string;
  updated_at: string;
}

export interface SectionBlock {
  id: string;
  section_id: string;
  page_id: string | null;
  block_type: 'text' | 'image' | 'link' | 'file';
  title: string | null;
  body: string | null;
  url: string | null;
  file_id: string | null;
  file_name?: string | null;
  file_mime?: string | null;
  sort_order: number;
  is_visible: number;
  created_at: string;
  updated_at: string;
}

export interface ClassItem {
  id: string;
  name_ar: string;
  short_name: string;
  group_num: 1 | 2;
  sort_order: number;
}

export interface SubjectItem {
  id: string;
  name_ar: string;
  active: number;
  sort_order: number;
}

export interface AuthUser {
  id: string;
  role: UserRole;
  principal_type: PrincipalType;
  principal_id: string;
  username?: string | null;
  full_name: string;
  identifier: string | null;
  class_id: string | null;
  active_class_id: string | null;
  remember_me: boolean;
  permissions?: SchoolAdminPermissions | null;
  needs_name_setup?: boolean;
  is_all_classes?: boolean;
  classes: ClassItem[];
  subjects: SubjectItem[];
  student_class: ClassItem | null;
}

export interface AccessCodeRecord {
  id: string;
  code: string;
  code_masked: string;
  code_type: 'teacher' | 'student';
  status: 'unassigned' | 'assigned' | 'active' | 'suspended' | 'revoked';
  assigned_user_id: string | null;
  user_name: string | null;
  user_status: string | null;
  user_class_id: string | null;
  user_class_name: string | null;
  assigned_classes_label?: string | null;
  group_num?: number | null;
  batch_label: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeacherRecord {
  id: string;
  full_name: string;
  identifier: string | null;
  status: 'active' | 'suspended';
  phone: string | null;
  email: string | null;
  notes: string | null;
  active_class_id: string | null;
  created_at: string;
  classes: ClassItem[];
  subjects: SubjectItem[];
  code_id: string | null;
  code: string | null;
  code_masked: string | null;
  code_status: string | null;
}

export interface StudentRecord {
  id: string;
  full_name: string;
  identifier: string | null;
  class_id: string | null;
  class_name: string | null;
  class_group: number | null;
  status: 'active' | 'suspended';
  phone: string | null;
  notes: string | null;
  created_at: string;
  code_id: string | null;
  code: string | null;
  code_masked: string | null;
  code_status: string | null;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: string;
  link_tab: string | null;
  link_item_id: string | null;
  is_read: number;
  created_at: string;
}

export type QuestionType = 'mcq' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay';

export interface PrintCardData {
  name: string;
  roleLabel: string;
  code: string;
  className?: string;
  subjectName?: string;
  loginUrl: string;
}

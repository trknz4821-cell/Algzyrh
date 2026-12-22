export type UserRole = 'admin' | 'teacher' | 'student';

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
  full_name: string;
  identifier: string | null;
  class_id: string | null;
  active_class_id: string | null;
  remember_me: boolean;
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

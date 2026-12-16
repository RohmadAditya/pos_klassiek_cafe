<?php

namespace App\Services;

use App\Models\ActivityLog;
use App\Models\User;

class AuditLogService
{
    public function record(
        User|int|null $actor,
        string $action,
        string $subjectType,
        ?int $subjectId = null,
        ?array $oldValues = null,
        ?array $newValues = null
    ): ActivityLog {
        $userId = $actor instanceof User ? $actor->id : $actor;

        return ActivityLog::create([
            'user_id' => $userId,
            'action' => $action,
            'subject_type' => $subjectType,
            'subject_id' => $subjectId,
            'old_values_json' => $oldValues,
            'new_values_json' => $newValues,
            'created_at' => now(),
        ]);
    }
}

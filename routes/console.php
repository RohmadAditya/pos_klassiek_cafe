<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('klassiek:backup --keep=14')
    ->dailyAt('02:00')
    ->withoutOverlapping()
    ->onFailure(function () {
        logger()->error('Jadwal backup otomatis Klassiek POS gagal dijalankan.');
    });

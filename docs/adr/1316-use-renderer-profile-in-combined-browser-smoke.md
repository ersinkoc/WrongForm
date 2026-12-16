# ADR 1316 — Use the approved renderer profile in the combined browser fixture

Durum: Kabul edildi

## Bağlam

Birleşik SMTP ve PDF provasında yerel Docker'ın varsayılan profili Chromium'un sandbox açılışını engelledi. ADR 0476, operatörün seçtiği profili yalnız geçici renderer konteynerine uygulayan mekanizmayı tanımlar.

## Karar

`deploy/smoke.sh --browser-smtp-pdf`, verilirse mevcut `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` yolunu testin renderer hizmetine uygular. Dosya yolunu başlatmadan önce çöz ve geçici Compose katmanını prova dizininde tut. Geçici renderer Chromium sandbox'ı, salt okunur kök, özel ağ ve var olan kaynak sınırlarıyla çalışır.

## Sonuçlar

Aynı onaylı test profili SMTP ve PDF'yi tek kurulumda doğrulamak için kullanılabilir. Normal Compose dağıtımında profil operatörün dağıtım koşullarına göre yönetilir.

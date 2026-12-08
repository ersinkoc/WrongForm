# ADR 0783 — Yanıt notu bahsetmeleri

Durum: Kabul edildi

## Bağlam

Yanıt üzerinde çalışan ekip, geçmiş sekmesindeki bir notu ilgili üyeye yönlendirebilmelidir.

## Karar

Not yazarı açıkça seçtiği en fazla on üyeyi tek not isteğinde bildirir. Aday listesi ve bildirim aynı yanıtın çalışma alanı kapsamını doğrular. Yalnız etkin ve yanıta erişebilen başka üyeler seçilir. Not ile bildirim aynı işlemde kaydedilir ve mevcut uygulama kanalı tercihi kullanılır.

## Sonuçlar

Bildirimde form, yanıt ve not kimliği bulunur. Not metni ve alıcı adresi bildirime veya outbox verisine eklenmez.

# ADR 0750 — Çalışan akışı güvenli biçimde iptal et

Durum: Kabul edildi

## Bağlam

Bir çalıştırma açık görevler veya zamanlayıcılar bekleyebilir. Yetkili kullanıcı iptal istediğinde bekleyen başka bir iş aynı anda çalışabilir.

## Karar

İptal için kuruluş ve çalışma alanındaki yanıt okuma ve akış yönetme izinleri gerekir. Akışın değişmez yayınında iptale izin verilmişse, işçiyle aynı çalıştırma kilidi altında tek bir iptal girdisi yazılır. İşçi motoru bu girdiyle ilerletir ve açık görevleri kapatır. Tamamlanmış karar kayıtları korunur. İptal girdisi beklerken yeni adım, zamanlayıcı veya görev kararı kabul edilmez.

## Sonuçlar

Tekrar edilen istekler ikinci bir iptal üretmez. İptal ve tamamlanma yarışında ilk kabul edilen motor girdisi geçerlidir.

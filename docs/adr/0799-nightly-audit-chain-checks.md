# ADR 0799 — Gece denetim zinciri kontrolü

Durum: Kabul edildi

## Bağlam

Kurulum yöneticisi, bütünlük sorununu elle doğrulama çalıştırmadan operasyon ekranında görebilmelidir.

## Karar

- PostgreSQL işçisi her gün 02.15 UTC'de platform zincirini ve kuruluş zincirlerini sırayla doğrular. Bir kuruluşun kontrolü ayrı işlemde tamamlanır.
- Son kontrol zamanı ve ilk bozuk sıra kapsam başına saklanır. Geciken iş daha yeni sonucu ezemez. Aynı kuyruk işi ilk çalışma zamanını kullanır.
- Platform İşler ekranı kontrol edilen kapsam sayısını, son kontrolü ve doğrulanmış bütünlük sorunlarını gösterir. Veriler yalnız platform yöneticisi oturumuna açılır.

## Sonuçlar

Platform yöneticisi mevcut operasyon ekranında sorunun kapsamını ve sıra numarasını görebilir.

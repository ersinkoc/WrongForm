# ADR 0730 — Yanıtı değiştiren akış adımları

Durum: Kabul edildi

## Bağlam

Akışın yanıt durumu, etiketleri, sorumlusu ve alanları mevcut yanıt politikalarıyla tutarlı kalmalıdır.

## Karar

Adımlar konağın yetkili yanıt güncelleme işlevini kullanır. Etiket değişikliğinde mevcut etiket sırası korunur, kaldırma önce uygulanır, yeni etiketler bir kez eklenir. Bir alan ifadesinin sonucu geçersizse hiçbir alan güncellemesi yapılmaz. Sorumlu ataması yalnız tam bir etkin hesap çözüldüğünde yapılır.

## Sonuçlar

Konağın kapsam, güncelleme kilidi ve doğrulama sorumluluğu sürer. Boş, dış veya birden çok atama sonucu işlem hatası üretir.

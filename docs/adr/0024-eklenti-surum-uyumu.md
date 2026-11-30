# 0024 — Eklenti sürüm uyumu

Durum: Kabul edildi

## Bağlam

Kernel ve kurulu paket sürümleri, eklenti kodu çalışmadan önce manifestteki npm SemVer aralıklarına göre denetlenmelidir. @oxog/plugin 1.0.3 yaşam döngüsü ve bağımlılık sırasını sağlar. Bu sürümdeki grafik düğümleri eklenti kimliklerini kullanır.

## Karar

SemVer aralıkları manifest doğrulama katmanında ayrıştırılır ve doğrulanmış kurulum sürümlerine uygulanır. Kullanılabilir kurulumların topolojik sıralamasını ve yaşam döngüsünü @oxog/plugin yürütür. SDK örneğine uygun olarak sunucu modülünün varsayılan export'u bir setup fonksiyonudur.

## Sonuçlar

Uyumsuz kurulumlar ve tüketicileri sunucu kodu çalışmadan elenir. ADR 0020'deki upstream sürüm kısıtı önerisi kayıtta kalır. Kernel'e çalışma zamanı bağımlılığı eklenmez.

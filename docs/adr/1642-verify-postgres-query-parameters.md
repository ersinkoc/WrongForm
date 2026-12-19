# ADR 1642 — PostgreSQL arama ve filtre parametrelerini doğrula

Durum: Kabul edildi

## Bağlam

Form araması, kayıtlı görünümler ve yanıt filtreleri PostgreSQL'e metin taşır. ASVS 1.2.4, değerlerin sorgu yapısından ayrı olduğunu gösteren kanıt ister.

## Karar

Uygulama kolonları ve işlemleri sabit tanımlardan seçer. Arama metni, filtre değerleri ve yayımlanmış şemadaki JSON alan anahtarları `$n` parametreleriyle sürücüye aktarılır. Form araması alt dize, yanıt etiket filtresi tam üyelik davranışını korur.

## Sonuçlar

PostgreSQL entegrasyonu noktalama içeren gerçek veri değerlerini ve çalışma alanı kapsamını doğrular. Derleyici testi değer değişse de sorgunun aynı kaldığını denetler. Diğer sorgu aileleri ve bağımsız eklentiler ASVS kaydında açık kalır.

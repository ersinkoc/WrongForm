# ADR 0322 — Tarayıcı eklenti adreslerini doğrulanmış içeriğe bağla

Durum: Kabul edildi

## Bağlam

Chrome aynı sürümlü eklentinin önceki derleme baytlarını değişmez önbellekten kullanabilir. Yeni belgedeki bütünlük kontrolü bu baytları haklı olarak reddeder ve editör açılmaz. Canlı önizlemede core-functions 0.1.0 için bu durum gözlendi.

## Karar

Üretim ve geliştirme import map'leri ile doldurma bootstrap aynı, paket sürümünü ve SHA-256 özetini taşıyan URL üretir. Sunucu URL özetini doğrulanmış manifestle karşılaştırır. Doğru adres üretimde değişmez önbellek kullanır. Daha eski, yalnız sürüm taşıyan adres yeniden doğrulama ister. Geliştirme önbelleğe alınmaz.

## Sonuçlar

Yeni belge doğrulanmış yeni içerik adresini kullanır. Paket sürümü, tenant kapsamı ve tarayıcı bütünlük kontrolü korunur.

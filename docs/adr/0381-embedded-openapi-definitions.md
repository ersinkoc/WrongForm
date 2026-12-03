# ADR 0381 — OpenAPI şemalarında yerel tanımlar

Durum: Kabul edildi

## Bağlam

Vld, iç içe yanıt filtrelerini yerel `$defs` ile üretir. OpenAPI belgesine gömülen şemanın kaynak kimliği yoksa referans belgenin kökünden çözülür.

## Karar

OpenAPI üreticisi yerel tanım referanslarına gömülü şemanın JSON Pointer konumunu ekler. Kendi kaynak kimliğini bildiren şemalar ve örnek veriler olduğu gibi işlenir.

## Sonuçlar

İstemci üreticileri kayıtlı görünüm ve toplu işlem şemalarındaki özyinelemeli filtreleri çözebilir.

# ADR 0385 — Form e-postalarının şablonları

Durum: Kabul edildi

## Bağlam

Form alındı ve ekip e-postaları teslim kanalından bağımsız, yerelleştirilmiş bir içerik biçimine ihtiyaç duyar.

## Karar

Sunucu `form-receipt` ve `form-team` için Türkçe ve İngilizce konu, metin ve HTML şablonlarını hazırlar. Bölgesel dil kodu kendi diline, desteklenmeyen dil İngilizceye döner. Marka adı, renk ve varsa doğrulanmış HTTP(S) logo adresi şablona eklenir. Alan değerleri ve URL'ler HTML'e kaçışlı yazılır, konu tek satıra indirilir.

Bildirim kanalı hazırlanmış `content` alanını alabilir. SMTP, form e-postalarının hazırlanmış içeriğini doğrular ve gönderir. Mevcut kanal şablonları kendi biçimlerini korur.

## Sonuçlar

Form e-postası şablonları sunucu dağıtımında yer alır ve gönderimden bağımsız sınanabilir.

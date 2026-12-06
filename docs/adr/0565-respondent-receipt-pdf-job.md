# ADR 0565 — Teşekkür PDF’sinin yanıtla işlenmesi

Durum: Kabul edildi

## Bağlam

Kabul edilen yanıtın PDF’si, yanıtlayan başka bir sayfaya geçtiğinde de bağımsız olarak üretilebilmeli.

## Karar

Yayında `showPdfDownload` açık bir mesaj varsa ve gereken sağlayıcı etkinse, yanıt kaydı aynı işlemde mevcut belge kuyruğuna oturum sahibi olarak tek iş yazar. İş kabul edilen revizyonu ve seçilen varsayılan şablon sürümünü dondurur. İşçi oturum sahibi, kuruluş, form yayını, izinli onay mesajı ve revizyonu hazırlıkta ve özel dosya yazımında denetler. Yanıtlayan işinin yönetim izin kümesi boştur.

## Sonuçlar

İstemci tekrarları aynı yanıtı ve işi kullanır. Sağlayıcı devre dışıyken yanıt normal akışta kabul edilir. İş, etkin yanıtı ilk revizyonu üzerinden üretir.

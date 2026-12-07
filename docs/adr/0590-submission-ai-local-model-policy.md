# ADR 0590 — Yanıt özelliklerinde yerel model ilkesi

Durum: Kabul edildi

## Bağlam

Kuruluş yanıt bilgisi işleyen AI özelliklerini, kurulumda yerel olarak çalışan modellere sınırlayabilmeli. Yedek üretim aynı ilkeyi taşımalı.

## Karar

`privacy.requireLocalForSubmissionData` kurulumsal sağlayıcı seçimini değiştirmeden kuruluş ayarlarında saklanır. `submission.*` ve `data.ask` isteklerinde sağlayıcı kataloğu seçilen tam model kimliğini yerel olarak bildirmelidir.

Denetim birincil ve olası yedek hedef için kota ayrımından ve üretim çağrısından önce yapılır. Görsel denetimi gerekiyorsa aynı katalog sonucu kullanılır. Ayarı göndermeyen eski istemciler mevcut ilkeyi korur.

## Sonuçlar

Kuruluş yanıt verisini yerel hedeflerle sınırlandırabilir. Builder çağrıları mevcut model yönlendirmesini kullanır.

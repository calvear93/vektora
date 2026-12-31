/** The process of the preview: what a shop does with an order. */
export const ORDER_PROCESS = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Orders" targetNamespace="http://example.com/orders">
  <bpmn:collaboration id="Shop">
    <bpmn:participant id="Pool" name="Shop" processRef="Order" />
  </bpmn:collaboration>
  <bpmn:process id="Order" isExecutable="true">
    <bpmn:laneSet id="Lanes">
      <bpmn:lane id="Sales" name="Sales"><bpmn:flowNodeRef>Start</bpmn:flowNodeRef></bpmn:lane>
      <bpmn:lane id="Store" name="Store"><bpmn:flowNodeRef>Pack</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start" name="Order received"><bpmn:messageEventDefinition /></bpmn:startEvent>
    <bpmn:userTask id="Review" name="Review the order">
      <bpmn:documentation>Check the address and that there is stock.</bpmn:documentation>
    </bpmn:userTask>
    <bpmn:boundaryEvent id="Wait" name="After one day" attachedToRef="Review" cancelActivity="false"><bpmn:timerEventDefinition /></bpmn:boundaryEvent>
    <bpmn:exclusiveGateway id="Ok" name="Can it be sent?" />
    <bpmn:task id="Pack" name="Pack it" />
    <bpmn:serviceTask id="Send" name="Ask for the courier" />
    <bpmn:sendTask id="Refuse" name="Tell the customer" />
    <bpmn:endEvent id="End" name="Sent" />
    <bpmn:endEvent id="Refused" name="Not sent" />
    <bpmn:sequenceFlow id="f1" sourceRef="Start" targetRef="Review" />
    <bpmn:sequenceFlow id="f2" sourceRef="Review" targetRef="Ok" />
    <bpmn:sequenceFlow id="f3" name="Yes" sourceRef="Ok" targetRef="Pack" />
    <bpmn:sequenceFlow id="f4" name="No" sourceRef="Ok" targetRef="Refuse" />
    <bpmn:sequenceFlow id="f5" sourceRef="Pack" targetRef="Send" />
    <bpmn:sequenceFlow id="f6" sourceRef="Send" targetRef="End" />
    <bpmn:sequenceFlow id="f7" sourceRef="Refuse" targetRef="Refused" />
    <bpmn:sequenceFlow id="f8" sourceRef="Wait" targetRef="Pack" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Drawing"><bpmndi:BPMNPlane id="Plane" bpmnElement="Shop">
    <bpmndi:BPMNShape id="Pool_di" bpmnElement="Pool" isHorizontal="true"><dc:Bounds x="160" y="60" width="900" height="360" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Sales_di" bpmnElement="Sales" isHorizontal="true"><dc:Bounds x="190" y="60" width="870" height="180" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Store_di" bpmnElement="Store" isHorizontal="true"><dc:Bounds x="190" y="240" width="870" height="180" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Start_di" bpmnElement="Start"><dc:Bounds x="240" y="132" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Review_di" bpmnElement="Review"><dc:Bounds x="330" y="110" width="110" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Ok_di" bpmnElement="Ok"><dc:Bounds x="500" y="125" width="50" height="50" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Pack_di" bpmnElement="Pack"><dc:Bounds x="620" y="290" width="110" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Wait_di" bpmnElement="Wait"><dc:Bounds x="395" y="172" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Send_di" bpmnElement="Send"><dc:Bounds x="800" y="290" width="110" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Refuse_di" bpmnElement="Refuse"><dc:Bounds x="620" y="110" width="110" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="End_di" bpmnElement="End"><dc:Bounds x="970" y="312" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Refused_di" bpmnElement="Refused"><dc:Bounds x="800" y="132" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNEdge id="f1_di" bpmnElement="f1"><di:waypoint x="276" y="150" /><di:waypoint x="330" y="150" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f2_di" bpmnElement="f2"><di:waypoint x="440" y="150" /><di:waypoint x="500" y="150" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f3_di" bpmnElement="f3"><di:waypoint x="525" y="175" /><di:waypoint x="525" y="330" /><di:waypoint x="620" y="330" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f4_di" bpmnElement="f4"><di:waypoint x="550" y="150" /><di:waypoint x="620" y="150" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f5_di" bpmnElement="f5"><di:waypoint x="730" y="330" /><di:waypoint x="800" y="330" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f6_di" bpmnElement="f6"><di:waypoint x="910" y="330" /><di:waypoint x="970" y="330" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f7_di" bpmnElement="f7"><di:waypoint x="730" y="150" /><di:waypoint x="800" y="150" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f8_di" bpmnElement="f8"><di:waypoint x="413" y="208" /><di:waypoint x="413" y="350" /><di:waypoint x="620" y="350" /></bpmndi:BPMNEdge>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
